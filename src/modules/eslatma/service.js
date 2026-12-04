// Avtomatik eslatmalar: rejalashtirish (reminder_jobs, PostgreSQL'da) va yuborish.
//
//  - Eslatmalar xotirada emas, jadvalda turadi: Render jarayoni qayta ishga tushsa ham yo'qolmaydi.
//  - Har eslatmaning noyob dedupe_key'i bor; yuborish tranzaksiyada (FOR UPDATE SKIP LOCKED):
//    bildirishnoma + "yuborildi" belgisi birga yoziladi — ikki instans bo'lsa ham bir marta yuboriladi.
//  - Yuborish oldidan navbat holati/vaqti qayta tekshiriladi: bekor/yakunlangan/o'zgargan bo'lsa yuborilmaydi.
//  - Bitta eslatma xato bersa: log + qayta urinish (3 martagacha), qolganlari davom etadi.
const db = require('../../db/pool');
const env = require('../../config/env');
const { getSettings } = require('../../lib/settings');
const { tashkentMs, fmtDate, isoDow, KUN_QISQA } = require('../../lib/time');
const { notify } = require('../navbat/notify');
const xabarlar = require('../eslatmalarim/service');

const FAOL = ['kutilmoqda', 'tasdiqlandi'];
const MAX_URINISH = 3;
const QAYTA_URINISH_DAQ = 5;
const SYNC_ORALIQ_MS = 10 * 60 * 1000;

const NAV_SQL = `
  SELECT n.id, n.student_id, n.status, n.sana, n.boshlanish, n.tugash, n.navbat_raqami, n.created_at,
         q.xodim_id, q.start_time, q.end_time,
         b.nomi AS bolim, b.xona, x.familiya AS x_familiya, x.ism AS x_ism,
         x.status AS xodim_faol, st.status AS talaba_faol
    FROM navbatlar n
    JOIN qabul_vaqti q ON q.id = n.qabul_vaqti_id
    JOIN bolimlar b    ON b.id = q.bolim_id
    JOIN users x       ON x.id = q.xodim_id
    JOIN users st      ON st.id = n.student_id`;

const startMs = (n) => tashkentMs(n.sana, n.boshlanish || n.start_time);
const endMs = (n) => tashkentMs(n.sana, n.tugash || n.end_time);
const keyOldin = (n, daq) => `navbat_oldin:${n.id}:${daq}:${startMs(n)}`;   // vaqt o'zgarsa kalit ham o'zgaradi
const keyKutish = (n) => `navbat_kutish:${n.id}`;

const daqLabel = (daq) => (daq % 60 === 0 ? `${daq / 60} soat` : `${daq} daqiqa`);

// ---- Rejalashtirish ------------------------------------------------------

async function upsertJob(client, { turi, n, userId, daq = null, at, key }) {
  // navbat_oldin: vaqt kalitning o'zida (boshlanish + necha daqiqa oldin) — mavjud eslatmaning vaqti o'zgarmaydi.
  // navbat_kutish: kalit navbatga bog'liq, vaqt esa sozlamaga ("necha soat") bog'liq — shuning uchun yangilanadi.
  await client.query(
    `INSERT INTO reminder_jobs (turi, bogliq_id, user_id, oldin_daq, yuborish_vaqti, dedupe_key)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (dedupe_key) DO UPDATE
        SET yuborish_vaqti = CASE WHEN reminder_jobs.turi = 'navbat_kutish' THEN EXCLUDED.yuborish_vaqti ELSE reminder_jobs.yuborish_vaqti END,
            holat = 'kutmoqda', xato = NULL, updated_at = now()
      WHERE reminder_jobs.holat = 'bekor'
         OR (reminder_jobs.holat = 'kutmoqda' AND reminder_jobs.turi = 'navbat_kutish'
             AND reminder_jobs.yuborish_vaqti IS DISTINCT FROM EXCLUDED.yuborish_vaqti)`,   // yuborilgan/xato qayta tirilmaydi
    [turi, n.id, userId, daq, new Date(at), key],
  );
}

/**
 * Navbatning eslatmalarini hozirgi holat va sozlamaga moslab qayta rejalashtiradi (idempotent):
 * kerakli eslatmalar qo'shiladi, keraksizlari (bekor/yakunlangan navbat, o'zgargan vaqt, olib
 * tashlangan sozlama) "bekor" qilinadi.
 */
async function syncNavbat(client, navbatId, s) {
  s = s || await getSettings(client);
  const { rows: [n] } = await client.query(`${NAV_SQL} WHERE n.id = $1`, [navbatId]);
  const keep = [];
  if (n && FAOL.includes(n.status)) {
    const now = Date.now();
    const start = startMs(n);
    if (start > now) {
      for (const soat of s.eslatma_oldin_soat || []) {
        const daq = Math.round(Number(soat) * 60);
        const at = start - daq * 60_000;
        if (!(daq > 0)) continue;
        const key = keyOldin(n, daq);
        keep.push(key);                                   // mavjud (hatto muddati o'tib ketgan, lekin navbat boshlanmagan) eslatma bekor qilinmaydi — kechikib bo'lsa ham yuboriladi
        if (at > now) await upsertJob(client, { turi: 'navbat_oldin', n, userId: n.student_id, daq, at, key });   // o'tib ketgan vaqtga yangi eslatma qo'yilmaydi
      }
    }
    if (n.status === 'kutilmoqda' && endMs(n) > now) {
      const at = new Date(n.created_at).getTime() + Number(s.eslatma_kutish_soat) * 3_600_000;
      const key = keyKutish(n);
      keep.push(key);
      await upsertJob(client, { turi: 'navbat_kutish', n, userId: n.xodim_id, at, key });
    }
  }
  await client.query(
    `UPDATE reminder_jobs SET holat = 'bekor', xato = 'Navbat holati, vaqti yoki sozlama o''zgardi', updated_at = now()
      WHERE bogliq_jadval = 'navbatlar' AND bogliq_id = $1 AND holat = 'kutmoqda' AND NOT (dedupe_key = ANY($2::text[]))`,
    [navbatId, keep],
  );
}

/** Navbatlar bekor/yakunlanganda ularning kutilayotgan eslatmalarini bekor qiladi */
async function cancelNavbatJobs(client, navbatIds, sabab = 'Navbat bekor qilindi') {
  if (!navbatIds.length) return 0;
  const { rowCount } = await client.query(
    `UPDATE reminder_jobs SET holat = 'bekor', xato = $2, updated_at = now()
      WHERE bogliq_jadval = 'navbatlar' AND bogliq_id = ANY($1::bigint[]) AND holat = 'kutmoqda'`,
    [navbatIds, String(sabab).slice(0, 300)],
  );
  return rowCount;
}

/**
 * Asosiy tranzaksiya ichida chaqiriladigan xavfsiz variantlar: eslatma xatosi bronni/holat
 * o'zgarishini bekor qilmasligi uchun SAVEPOINT ichida bajariladi.
 */
async function inSavepoint(client, fn) {
  await client.query('SAVEPOINT eslatma_sp');
  try {
    await fn();
    await client.query('RELEASE SAVEPOINT eslatma_sp');
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT eslatma_sp');
    console.error('eslatma rejalashtirish xatosi:', e.message);
  }
}
const scheduleNavbat = (client, navbatId) => inSavepoint(client, () => syncNavbat(client, navbatId));
const cancelJobs = (client, ids, sabab) => inSavepoint(client, () => cancelNavbatJobs(client, ids, sabab));

/** Barcha faol kelgusi navbatlarni moslaydi (ishga tushganda, sozlama o'zgarganda, har 10 daqiqada) */
async function syncAll(q = db) {
  const s = await getSettings(q);
  const { rows } = await q.query(
    `SELECT id FROM navbatlar WHERE status IN ('kutilmoqda','tasdiqlandi') AND sana >= (now() AT TIME ZONE 'Asia/Tashkent')::date`);
  for (const r of rows) {
    try { await syncNavbat(q, r.id, s); } catch (e) { console.error(`eslatma sync #${r.id}:`, e.message); }
  }
  // Faol bo'lmay qolgan navbatlarning qolib ketgan eslatmalari
  await q.query(
    `UPDATE reminder_jobs j SET holat = 'bekor', xato = 'Navbat faol emas', updated_at = now()
      WHERE j.holat = 'kutmoqda' AND j.bogliq_jadval = 'navbatlar'
        AND NOT EXISTS (SELECT 1 FROM navbatlar n WHERE n.id = j.bogliq_id AND n.status IN ('kutilmoqda','tasdiqlandi'))`);
  return rows.length;
}

// ---- Yuborish --------------------------------------------------------------

/** Bitta eslatmani yuboradi yoki sababi bilan bekor qiladi. Tranzaksiya ichida chaqiriladi. */
async function deliver(c, job) {
  const bekor = async (sabab) => {
    await c.query(`UPDATE reminder_jobs SET holat = 'bekor', xato = $2, updated_at = now() WHERE id = $1`, [job.id, sabab]);
    return 'bekor';
  };
  const { rows: [n] } = await c.query(`${NAV_SQL} WHERE n.id = $1`, [job.bogliq_id]);
  if (!n) return bekor('Navbat topilmadi');
  if (!FAOL.includes(n.status)) return bekor(`Navbat holati: ${n.status}`);

  const now = Date.now();
  if (job.turi === 'navbat_oldin') {
    const start = startMs(n);
    if (start <= now) return bekor('Navbat vaqti o\'tib ketgan');
    if (!n.talaba_faol) return bekor('Talaba hisobi bloklangan');
    if (job.dedupe_key !== keyOldin(n, job.oldin_daq)) return bekor('Navbat vaqti o\'zgargan');   // kalitda boshlanish vaqti bor

    const vaqt = n.boshlanish || `qabul ${n.start_time}–${n.end_time}`;
    await notify(c, n.student_id,
      `⏰ Navbatingizga ${daqLabel(job.oldin_daq)} qoldi: ${fmtDate(n.sana)} (${KUN_QISQA[isoDow(n.sana)]}) ${vaqt}, ${n.x_familiya} ${n.x_ism[0]}., ${n.bolim}${n.xona ? `, ${n.xona}-xona` : ''}, №${n.navbat_raqami}`,
      { sarlavha: 'Navbat eslatmasi', turi: 'eslatma', havola: `/navbat/${n.id}` });
  } else if (job.turi === 'navbat_kutish') {
    if (n.status !== 'kutilmoqda') return bekor('Navbat allaqachon ko\'rib chiqilgan');
    if (endMs(n) <= now) return bekor('Qabul vaqti tugagan');
    if (!n.xodim_faol) return bekor('Xodim hisobi bloklangan');
    const s = await getSettings(c);
    await notify(c, n.xodim_id,
      `⏳ ${fmtDate(n.sana)} №${n.navbat_raqami} navbat ${s.eslatma_kutish_soat} soatdan beri ko'rib chiqilmayapti. Tasdiqlang yoki rad eting.`,
      { sarlavha: 'Ko\'rib chiqilmagan navbat', turi: 'eslatma', havola: `/navbat/${n.id}` });
  } else {
    return bekor('Noma\'lum eslatma turi');
  }

  await c.query(
    `UPDATE reminder_jobs SET holat = 'yuborildi', yuborilgan = now(), urinishlar = urinishlar + 1, xato = NULL, updated_at = now()
      WHERE id = $1`, [job.id]);
  return 'yuborildi';
}

async function markFailed(id, err) {
  await db.query(
    `UPDATE reminder_jobs
        SET urinishlar = urinishlar + 1, xato = $2, updated_at = now(),
            holat = CASE WHEN urinishlar + 1 >= $3 THEN 'xato' ELSE 'kutmoqda' END,
            yuborish_vaqti = now() + make_interval(mins => $4)
      WHERE id = $1 AND holat = 'kutmoqda'`,
    [id, String(err.message || err).slice(0, 500), MAX_URINISH, QAYTA_URINISH_DAQ]);
}

/** Muddati kelgan eslatmalarni birma-bir yuboradi. */
async function processDue({ limit = 200 } = {}) {
  const s = await getSettings();
  const stats = { yuborildi: 0, bekor: 0, xato: 0, ochirilgan: false };
  if (!s.eslatma_yoqilgan) return { ...stats, ochirilgan: true };
  const turlar = [];
  if (s.eslatma_navbat) turlar.push('navbat_oldin');
  if (s.eslatma_kutish) turlar.push('navbat_kutish');
  if (!turlar.length) return stats;

  for (let i = 0; i < limit; i++) {
    let jobId = null;
    try {
      const out = await db.tx(async (c) => {
        const { rows: [job] } = await c.query(
          `SELECT * FROM reminder_jobs
            WHERE holat = 'kutmoqda' AND yuborish_vaqti <= now() AND turi = ANY($1::text[])
            ORDER BY yuborish_vaqti, id LIMIT 1 FOR UPDATE SKIP LOCKED`, [turlar]);
        if (!job) return null;
        jobId = job.id;
        return deliver(c, job);
      });
      if (!out) break;
      stats[out]++;
    } catch (e) {
      stats.xato++;
      console.error(`eslatma #${jobId ?? '?'} yuborilmadi:`, e.message);
      if (jobId === null) break;                                   // so'rovning o'zi xato — aylanib qolmaylik
      await markFailed(jobId, e).catch((e2) => console.error('eslatma xatosini yozib bo\'lmadi:', e2.message));
    }
  }
  return stats;
}

// ---- Scheduler -----------------------------------------------------------------

let running = false;
let lastSync = 0;

/** Bitta aylanish: (kerak bo'lsa) moslash + muddati kelganlarni yuborish. Cron endpoint ham shuni chaqiradi. */
async function tick({ forceSync = false } = {}) {
  if (running) return { skipped: true };
  running = true;
  try {
    let sinxron = 0;
    if (forceSync || Date.now() - lastSync > SYNC_ORALIQ_MS) { sinxron = await syncAll(); lastSync = Date.now(); }
    const natija = await processDue();
    let xabar = null;
    try { xabar = await xabarlar.tick(); } catch (e) { console.error('eslatma/xabar tick xatosi:', e.message); }
    return { ...natija, sinxron, xabarlar: xabar };
  } finally {
    running = false;
  }
}

let timer = null;
function startScheduler() {
  if (timer || !env.ESLATMA_SCHEDULER) return false;
  const run = () => tick().catch((e) => console.error('eslatma scheduler xatosi:', e.message));
  setTimeout(run, 3000);                                          // ishga tushgach darrov: eski navbatlar uchun ham rejalashtiradi
  timer = setInterval(run, env.ESLATMA_INTERVAL_SEC * 1000);
  return true;
}
function stopScheduler() { if (timer) { clearInterval(timer); timer = null; } }
const resetState = () => { running = false; lastSync = 0; };

module.exports = {
  syncNavbat, syncAll, cancelNavbatJobs, scheduleNavbat, cancelJobs,
  processDue, tick, startScheduler, stopScheduler, resetState,
};
