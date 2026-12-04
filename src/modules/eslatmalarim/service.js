// Eslatmalar bo'limi (kalendar/reminder) va admin xabarlari.
//
//  3 daraja:
//   oddiy     — bir marta (ilova + Telegram)
//   zarur     — o'qilmasa/tasdiqlanmasa 30 daqiqadan keyin bir marta takrorlanadi
//   majburiy  — "Tushundim" bosilguncha har 15 daqiqada takrorlanadi (8 martagacha), saytda banner turadi
//
//  Kimga: shaxsiy (o'ziga) yoki auditoriyaga (faqat admin): rollar, rektorat, fakultet/guruh/kurs, alohida foydalanuvchilar.
//  Yuborish vaqti — Asia/Tashkent; muddati kelganda scheduler yuboradi. Hammasi PostgreSQL'da (restartda yo'qolmaydi),
//  har bir kishiga bir eslatma bir marta (UNIQUE eslatma_id+user_id).
const db = require('../../db/pool');
const { tashkentMs, today, isYmd } = require('../../lib/time');
const { AppError, forbidden, notFound } = require('../../lib/http');
const { audit } = require('../../lib/audit');
const { userScope, userInScope, subtree } = require('../../lib/scope');

const TURLAR = ['oddiy', 'zarur', 'majburiy'];
const TUR_LABEL = { oddiy: 'Oddiy', zarur: 'Zarur', majburiy: 'Majburiy' };
const TUR_BELGI = { oddiy: '🔔', zarur: '⚠️', majburiy: '🚨' };
const TAKROR = { zarur: { daq: 30, max: 1 }, majburiy: { daq: 15, max: 8 } };
const ROLLAR = { student: 'Talabalar', tyutor: 'Tyutorlar', dekanat: 'Dekanat', teacher: 'O\'qituvchilar', xodim: 'Xodimlar', admin: 'Administratorlar' };
const MAX_QABUL = 5000;
const MAX_SHAXSIY = 200;
const MAX_URINISH = 3;

// Kim boshqalarga xabar yubora oladi: admin — hammaga; dekanat — o'z fakultetiga; tyutor — o'z guruhlari talabalariga
const SENDER_ROLES = ['admin', 'dekanat', 'tyutor'];
const canSend = (u) => !!u && SENDER_ROLES.includes(u.role);
const DEKANAT_RUXSAT = ['student', 'tyutor', 'teacher', 'xodim', 'dekanat'];   // dekanat yubora oladigan rollar
// Dekan / zamdekan lavozim matni bo'yicha aniqlanadi (dekanat_user_info.lavozim yoki xodim_bolim.lavozim)
const LAV_DEKAN = '^\\s*(fakultet\\s+)?dekan(i)?\\s*$';
const LAV_ZAM = '(o.?rinbosar|zamdekan)';

const ymdOf = (ms) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 10);   // Toshkent (UTC+5) sanasi

/** sana (YYYY-MM-DD) + soat (HH:MM), Toshkent vaqti -> Date */
function vaqtDan(sana, soat) {
  if (!isYmd(sana) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(soat || ''))) throw new AppError('Sana yoki vaqt noto\'g\'ri');
  const [y, m, d] = sana.split('-').map(Number);
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d) throw new AppError('Sana noto\'g\'ri (bunday kun yo\'q)');
  return new Date(tashkentMs(sana, soat));
}

// ---- Auditoriya -------------------------------------------------------------------------------

/**
 * Forma maydonlaridan auditoriya (spec): rollar, hamma, dekan, zamdekan, rektorat,
 * fakultet/guruh/kurs (talabalar uchun), alohida foydalanuvchilar (login yoki user_ids).
 * Ruxsat tekshiruvi bu yerda emas — cheklash() da (kim kimga yubora oladi).
 */
async function parseAuditoriya(body, q = db) {
  const arr = (v) => (Array.isArray(v) ? v : v === undefined || v === '' ? [] : [v]);
  const tanlov = arr(body.rollar);
  const hamma = tanlov.includes('hamma');
  const rollar = hamma ? Object.keys(ROLLAR) : tanlov.filter((r) => Object.hasOwn(ROLLAR, r));
  const spec = { rollar, rektorat: hamma || tanlov.includes('rektorat') };
  if (hamma) spec.hamma = true;
  if (tanlov.includes('dekan')) spec.dekan = true;
  if (tanlov.includes('zamdekan')) spec.zamdekan = true;
  if (rollar.includes('student') && !hamma) {
    if (body.fakultet) spec.fakultet = Number(body.fakultet) || null;
    if (body.guruh) spec.guruh = String(body.guruh).trim().slice(0, 50) || null;
    if (body.kurs) spec.kurs = Number(body.kurs) || null;
  }
  const logins = String(body.logins || '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const ids = [...new Set(arr(body.user_ids).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (logins.length || ids.length) {
    const { rows } = await q.query(
      `SELECT id, lower(login) AS login, familiya, ism FROM users
        WHERE status AND (lower(login) = ANY($1::text[]) OR id = ANY($2::bigint[]))`, [logins, ids]);
    const topilgan = new Set(rows.map((r) => r.login));
    const topilganId = new Set(rows.map((r) => r.id));
    const yoq = [...logins.filter((l) => !topilgan.has(l)), ...ids.filter((i) => !topilganId.has(i)).map((i) => `#${i}`)];
    if (yoq.length) throw new AppError(`Foydalanuvchi topilmadi yoki bloklangan: ${yoq.slice(0, 5).join(', ')}`);
    spec.users = rows.map((r) => r.id);
    spec.names = rows.slice(0, 3).map((r) => `${r.familiya} ${(r.ism || '')[0] || ''}.`);
  }
  if (!rollar.length && !spec.rektorat && !spec.dekan && !spec.zamdekan && !spec.users?.length) {
    throw new AppError('Kamida bitta qabul qiluvchi guruhni tanlang');
  }
  return spec;
}

/**
 * Yuboruvchining huquqiga qarab auditoriyani tekshiradi va cheklaydi (server tomonida — formaga ishonilmaydi):
 *  admin   — hammaga;
 *  dekanat — faqat o'z fakultetidagi talaba/tyutor/o'qituvchi/xodim/dekanat (scopeFak yoziladi);
 *  tyutor  — faqat o'z guruhlaridagi talabalar (tyutorId yoziladi).
 * Yuboruvchining o'ziga nusxa (spec.users ichida o'z ID si) har doim mumkin.
 */
async function cheklash(actor, spec, req) {
  if (actor.role === 'admin') return spec;
  const out = { ...spec };
  const boshqalar = (spec.users || []).filter((id) => id !== actor.id);
  const targets = boshqalar.length
    ? (await db.query(
      `SELECT u.id, u.role, u.login, si.guruh FROM users u LEFT JOIN student_info si ON si.user_id = u.id
        WHERE u.id = ANY($1::bigint[])`, [boshqalar])).rows
    : [];
  const yoq = (t) => forbidden(`Bu foydalanuvchiga xabar yuborish huquqingiz yo'q: ${t.login}`);

  if (actor.role === 'dekanat') {
    const sc = await userScope(actor, req);
    if (!sc.fakultetId) throw forbidden('Sizga fakultet biriktirilmagan — xabar yuborib bo\'lmaydi');
    if (spec.hamma) { out.rollar = DEKANAT_RUXSAT; out.rektorat = false; }
    else if (spec.rektorat || (spec.rollar || []).some((r) => !DEKANAT_RUXSAT.includes(r))) {
      throw forbidden('Dekanat faqat o\'z fakultetidagi foydalanuvchilarga xabar yubora oladi');
    }
    out.scopeFak = sc.fakultetId;
    delete out.fakultet;                                   // fakultet doirasi scopeFak bilan majburan belgilanadi
    for (const t of targets) {
      if (!DEKANAT_RUXSAT.includes(t.role) || !(await userInScope(t, sc))) throw yoq(t);
    }
    return out;
  }

  if (actor.role === 'tyutor') {
    const { rows } = await db.query('SELECT guruh FROM tyutor_guruh WHERE tyutor_id = $1', [actor.id]);
    const mine = rows.map((r) => r.guruh);
    if (!mine.length) throw forbidden('Sizga guruh biriktirilmagan — xabar yuborib bo\'lmaydi');
    const faqatTalaba = spec.hamma || ((spec.rollar || []).every((r) => r === 'student') && !spec.rektorat);
    if (spec.dekan || spec.zamdekan || !faqatTalaba) {
      throw forbidden('Tyutor faqat o\'z guruhlaridagi talabalarga xabar yubora oladi');
    }
    if (spec.hamma) { out.rollar = ['student']; out.rektorat = false; delete out.dekan; delete out.zamdekan; }
    if (spec.guruh && !mine.includes(spec.guruh)) throw forbidden('Bu guruh sizga biriktirilmagan');
    out.tyutorId = actor.id;
    delete out.fakultet;
    for (const t of targets) {
      if (t.role !== 'student' || !mine.includes(t.guruh)) throw yoq(t);
    }
    return out;
  }
  throw forbidden('Boshqalarga xabar yuborish huquqingiz yo\'q');
}

/** Auditoriya -> faol foydalanuvchilar ID ro'yxati (yuborish paytida hisoblanadi) */
async function recipients(spec, q = db) {
  const bolimIds = spec.scopeFak ? await subtree(spec.scopeFak, q) : [];
  const { rows } = await q.query(
    `SELECT DISTINCT u.id
       FROM users u
       LEFT JOIN student_info si ON si.user_id = u.id
       LEFT JOIN guruhlar g ON g.nomi = si.guruh
      WHERE u.status AND (
            (u.role = ANY($1::text[]) AND (
               (u.role = 'student'
                  AND ($2::bigint IS NULL OR g.fakultet_id = $2) AND ($3::text IS NULL OR si.guruh = $3) AND ($4::int IS NULL OR si.kurs = $4)
                  AND ($7::bigint IS NULL OR g.fakultet_id = $7)
                  AND ($8::bigint IS NULL OR si.guruh IN (SELECT tg.guruh FROM tyutor_guruh tg WHERE tg.tyutor_id = $8)))
               OR (u.role <> 'student'
                  AND ($7::bigint IS NULL OR EXISTS (SELECT 1 FROM xodim_bolim sx WHERE sx.user_id = u.id AND sx.bolim_id = ANY($9::bigint[]))))))
         OR ($5::boolean AND EXISTS (SELECT 1 FROM xodim_bolim xb JOIN bolimlar b ON b.id = xb.bolim_id
                                      WHERE xb.user_id = u.id AND b.turi = 'rektorat'))
         OR (u.role = 'dekanat' AND ($10::boolean OR $11::boolean)
             AND ($7::bigint IS NULL OR EXISTS (SELECT 1 FROM xodim_bolim sx WHERE sx.user_id = u.id AND sx.bolim_id = ANY($9::bigint[])))
             AND (($10::boolean AND (EXISTS (SELECT 1 FROM dekanat_user_info d WHERE d.user_id = u.id AND d.lavozim ~* $12)
                                      OR EXISTS (SELECT 1 FROM xodim_bolim xl WHERE xl.user_id = u.id AND xl.lavozim ~* $12)))
               OR ($11::boolean AND (EXISTS (SELECT 1 FROM dekanat_user_info d WHERE d.user_id = u.id AND d.lavozim ~* $13)
                                      OR EXISTS (SELECT 1 FROM xodim_bolim xl WHERE xl.user_id = u.id AND xl.lavozim ~* $13)))))
         OR u.id = ANY($6::bigint[]))
      LIMIT ${MAX_QABUL + 1}`,
    [spec.rollar || [], spec.fakultet || null, spec.guruh || null, spec.kurs || null, !!spec.rektorat, spec.users || [],
      spec.scopeFak || null, spec.tyutorId || null, bolimIds, !!spec.dekan, !!spec.zamdekan, LAV_DEKAN, LAV_ZAM]);
  if (rows.length > MAX_QABUL) throw new AppError(`Qabul qiluvchilar juda ko'p (${MAX_QABUL} dan oshmasin)`);
  return rows.map((r) => r.id);
}

function auditoriyaMatn(spec, fakultetNomi = null) {
  if (spec.shaxsiy) return 'Shaxsiy';
  const p = [];
  if (spec.hamma) p.push(spec.scopeFak ? 'Hammaga (o\'z fakulteti)' : 'Hammaga');
  else {
    for (const r of spec.rollar || []) {
      if (r !== 'student') { p.push(ROLLAR[r]); continue; }
      const f = [fakultetNomi, spec.guruh, spec.kurs ? `${spec.kurs}-kurs` : null, spec.tyutorId && !spec.guruh ? 'o\'z guruhlarim' : null].filter(Boolean);
      p.push(f.length ? `Talabalar (${f.join(', ')})` : 'Talabalar');
    }
    if (spec.dekan) p.push('Dekan');
    if (spec.zamdekan) p.push('Zamdekan');
    if (spec.rektorat) p.push('Rektorat');
  }
  if (spec.users?.length) p.push(spec.names?.length && spec.users.length <= 3 ? spec.names.join(', ') : `${spec.users.length} ta alohida foydalanuvchi`);
  return p.join(', ');
}

/** Xabar matniga yuboruvchi imzosi qo'shiladi: "— Rahimov A., Dekan" (shaxsiy eslatmada yo'q) */
async function imzo(c, e) {
  if (e.auditoriya?.shaxsiy) return '';
  const { rows: [y] } = await c.query(
    `SELECT u.familiya, u.ism,
            COALESCE(NULLIF(d.lavozim, ''), (SELECT NULLIF(xb.lavozim, '') FROM xodim_bolim xb WHERE xb.user_id = u.id ORDER BY xb.asosiy DESC LIMIT 1)) AS lavozim
       FROM users u LEFT JOIN dekanat_user_info d ON d.user_id = u.id WHERE u.id = $1`, [e.yaratuvchi_id]);
  return y ? `\n— ${y.familiya || ''} ${(y.ism || '')[0] || ''}.${y.lavozim ? `, ${y.lavozim}` : ''}`.replace(/\s+\./, '.') : '';
}

// ---- Yaratish / bekor qilish ------------------------------------------------------------------------

async function create({ actor, turi, sarlavha, matn = '', vaqt, auditoriya, req }) {
  if (!TURLAR.includes(turi)) throw new AppError('Eslatma darajasini tanlang (oddiy, zarur yoki majburiy)');
  sarlavha = String(sarlavha || '').trim();
  matn = String(matn || '').trim();
  if (!sarlavha) throw new AppError('Sarlavha yoki matn kiriting');
  if (sarlavha.length > 200) throw new AppError('Sarlavha 200 belgidan oshmasin');
  if (matn.length > 2000) throw new AppError('Matn 2000 belgidan oshmasin');

  const shaxsiy = !!auditoriya.shaxsiy;
  if (!shaxsiy) {
    if (!canSend(actor)) throw forbidden('Boshqalarga xabar yuborish faqat administrator, dekanat va tyutorlarga ruxsat etilgan');
    auditoriya = await cheklash(actor, auditoriya, req);
  }
  const now = Date.now();
  const at = vaqt ? vaqt.getTime() : now;
  if (shaxsiy && at < now - 60_000) throw new AppError('Bu vaqt o\'tib ketgan. Kelgusi vaqtni tanlang');
  if (at > now + 366 * 24 * 3600_000) throw new AppError('Eslatma ko\'pi bilan 1 yil oldindan qo\'yiladi');

  if (shaxsiy) {
    const { rows: [c] } = await db.query(
      "SELECT count(*)::int AS n FROM eslatma_xabar WHERE yaratuvchi_id = $1 AND holat = 'rejalangan' AND (auditoriya->>'shaxsiy') IS NOT NULL", [actor.id]);
    if (c.n >= MAX_SHAXSIY) throw new AppError(`Rejalangan eslatmalar ${MAX_SHAXSIY} tadan oshmasin. Eskilarini o'chiring`);
  } else {
    await recipients(auditoriya);   // chegaradan oshsa shu yerda xato beradi
  }
  const { rows: [e] } = await db.query(
    `INSERT INTO eslatma_xabar (yaratuvchi_id, turi, sarlavha, matn, yuborish_vaqti, auditoriya)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [actor.id, turi, sarlavha, matn, new Date(Math.max(at, shaxsiy ? at : now)), JSON.stringify(auditoriya)]);
  await audit({ req, userId: actor.id, amal: shaxsiy ? 'eslatma.create' : 'xabar.create', obyekt: 'eslatmalar', obyektId: e.id, yangi: { turi, auditoriya: shaxsiy ? 'shaxsiy' : auditoriyaMatn(auditoriya) } });
  return e.id;
}

async function bekor(actor, id, req) {
  const { rows: [e] } = await db.query('SELECT id, yaratuvchi_id, holat FROM eslatma_xabar WHERE id = $1', [id]);
  if (!e) throw notFound('Eslatma topilmadi');
  if (e.yaratuvchi_id !== actor.id && actor.role !== 'admin') throw notFound('Eslatma topilmadi');   // boshqaning eslatmasi ko'rinmaydi
  if (e.holat !== 'rejalangan') throw new AppError('Faqat hali yuborilmagan eslatmani bekor qilish mumkin');
  await db.query("UPDATE eslatma_xabar SET holat = 'bekor', updated_at = now() WHERE id = $1 AND holat = 'rejalangan'", [id]);
  await audit({ req, userId: actor.id, amal: 'eslatma.bekor', obyekt: 'eslatmalar', obyektId: id });
}

// ---- Yuborish (scheduler) ---------------------------------------------------------------------------------------

async function deliver(c, e) {
  const ids = e.auditoriya.shaxsiy ? [e.yaratuvchi_id] : await recipients(e.auditoriya, c);
  const takror = TAKROR[e.turi];
  const matn = (e.matn || e.sarlavha) + await imzo(c, e);
  const { rows } = await c.query(
    `INSERT INTO eslatma_xabar_qabul (eslatma_id, user_id, keyingi_takror)
     SELECT $1, u, CASE WHEN $3::int IS NULL THEN NULL ELSE now() + make_interval(mins => $3::int) END
       FROM unnest($2::bigint[]) AS u
     ON CONFLICT (eslatma_id, user_id) DO NOTHING RETURNING user_id`,
    [e.id, ids, takror?.daq ?? null]);
  if (rows.length) {
    await c.query(
      `INSERT INTO bildirishnomalar (user_id, matn, sarlavha, turi, havola, eslatma_id)
       SELECT u, $2, $3, $4, '/eslatmalarim', $5 FROM unnest($1::bigint[]) AS u`,
      [rows.map((r) => r.user_id), matn, `${TUR_BELGI[e.turi]} ${e.sarlavha}`, `eslatma_${e.turi}`, e.id]);
  }
  await c.query("UPDATE eslatma_xabar SET holat = 'yuborildi', yuborilgan = now(), qabul_soni = $2, xato = NULL, updated_at = now() WHERE id = $1", [e.id, rows.length]);
  return rows.length;
}

/** Muddati kelgan eslatmalarni yuboradi (har biri alohida tranzaksiya; xato bo'lsa boshqalar davom etadi) */
async function processDue({ limit = 50 } = {}) {
  const stats = { yuborildi: 0, qabul: 0, xato: 0 };
  for (let i = 0; i < limit; i++) {
    let id = null;
    try {
      const n = await db.tx(async (c) => {
        const { rows: [e] } = await c.query(
          `SELECT * FROM eslatma_xabar
            WHERE holat = 'rejalangan' AND yuborish_vaqti <= now()
              AND (urinishlar = 0 OR updated_at < now() - interval '5 minutes')
            ORDER BY yuborish_vaqti, id LIMIT 1 FOR UPDATE SKIP LOCKED`);
        if (!e) return null;
        id = e.id;
        return deliver(c, e);
      });
      if (n === null) break;
      stats.yuborildi++; stats.qabul += n;
    } catch (e) {
      stats.xato++;
      console.error(`eslatma #${id ?? '?'} yuborilmadi:`, e.message);
      if (id === null) break;
      await db.query(
        `UPDATE eslatma_xabar SET urinishlar = urinishlar + 1, xato = $2, updated_at = now(),
                holat = CASE WHEN urinishlar + 1 >= $3 THEN 'xato' ELSE holat END
          WHERE id = $1 AND holat = 'rejalangan'`, [id, String(e.message).slice(0, 500), MAX_URINISH]).catch(() => {});
    }
  }
  return stats;
}

/** Zarur/majburiy eslatmalarni takrorlaydi (tasdiqlanmaguncha) */
async function processTakror({ limit = 200 } = {}) {
  let yuborildi = 0;
  for (let i = 0; i < limit; i++) {
    const r = await db.tx(async (c) => {
      const { rows: [q] } = await c.query(
        `SELECT q.id, q.eslatma_id, q.user_id, q.takror, e.turi, e.sarlavha, e.matn, e.yaratuvchi_id, e.auditoriya
           FROM eslatma_xabar_qabul q
           JOIN eslatma_xabar e ON e.id = q.eslatma_id
           JOIN users u ON u.id = q.user_id AND u.status
          WHERE q.tasdiqlangan IS NULL AND q.keyingi_takror IS NOT NULL AND q.keyingi_takror <= now()
          ORDER BY q.keyingi_takror, q.id LIMIT 1 FOR UPDATE OF q SKIP LOCKED`);
      if (!q) return null;
      const cfg = TAKROR[q.turi];
      if (q.turi === 'zarur') {            // o'qilgan bo'lsa takrorlash shart emas
        const { rowCount } = await c.query('SELECT 1 FROM bildirishnomalar WHERE eslatma_id = $1 AND user_id = $2 AND oqilgan LIMIT 1', [q.eslatma_id, q.user_id]);
        if (rowCount) { await c.query('UPDATE eslatma_xabar_qabul SET keyingi_takror = NULL WHERE id = $1', [q.id]); return 'otkazildi'; }
      }
      await c.query(
        `INSERT INTO bildirishnomalar (user_id, matn, sarlavha, turi, havola, eslatma_id)
         VALUES ($1, $2, $3, $4, '/eslatmalarim', $5)`,
        [q.user_id, (q.matn || q.sarlavha) + await imzo(c, q), `${TUR_BELGI[q.turi]} Takroriy: ${q.sarlavha}`, `eslatma_${q.turi}`, q.eslatma_id]);
      const oxirgi = q.takror + 1 >= cfg.max;
      await c.query(
        `UPDATE eslatma_xabar_qabul SET takror = takror + 1,
                keyingi_takror = CASE WHEN $2 THEN NULL ELSE now() + make_interval(mins => $3::int) END WHERE id = $1`,
        [q.id, oxirgi, cfg.daq]);
      return 'yuborildi';
    });
    if (r === null) break;
    if (r === 'yuborildi') yuborildi++;
  }
  return { takror: yuborildi };
}

async function tick() {
  const a = await processDue();
  const b = await processTakror();
  return { ...a, ...b };
}

// ---- Tasdiqlash ("Tushundim") -----------------------------------------------------------------------------------------------

async function tasdiqla(userId, eslatmaId) {
  const { rows: [q] } = await db.query('SELECT id, tasdiqlangan FROM eslatma_xabar_qabul WHERE eslatma_id = $1 AND user_id = $2', [eslatmaId, userId]);
  if (!q) throw notFound('Eslatma topilmadi');
  if (!q.tasdiqlangan) {
    await db.query('UPDATE eslatma_xabar_qabul SET tasdiqlangan = now(), keyingi_takror = NULL WHERE id = $1', [q.id]);
    await db.query('UPDATE bildirishnomalar SET oqilgan = TRUE, oqilgan_vaqt = now() WHERE eslatma_id = $1 AND user_id = $2 AND NOT oqilgan', [eslatmaId, userId]);
  }
  return !q.tasdiqlangan;
}

/** Saytdagi banner uchun: tasdiqlanmagan majburiy eslatmalar */
async function majburiyOchiq(userId) {
  const { rows } = await db.query(
    `SELECT e.id, e.sarlavha, e.matn FROM eslatma_xabar_qabul q JOIN eslatma_xabar e ON e.id = q.eslatma_id
      WHERE q.user_id = $1 AND q.tasdiqlangan IS NULL AND e.turi = 'majburiy'
      ORDER BY q.yuborilgan DESC LIMIT 3`, [userId]);
  return rows;
}

// ---- Kalendar va ro'yxatlar (shaxsiy sahifa) -----------------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
const HAFTA = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
const OYLAR = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

/** Oy kalendari: kunlar, har kundagi shaxsiy eslatmalar soni va eng yuqori darajasi, navbatlar */
async function oyKalendar(userId, oy) {
  const [y, m] = /^\d{4}-(0[1-9]|1[0-2])$/.test(oy || '') ? oy.split('-').map(Number) : today().slice(0, 7).split('-').map(Number);
  const dan = `${y}-${pad(m)}-01`;
  const kunSoni = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const gacha = `${y}-${pad(m)}-${pad(kunSoni)}`;
  const boshHafta = ((new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7);     // 0 = dushanba

  const [{ rows: es }, { rows: nv }] = await Promise.all([
    db.query(
      `SELECT (yuborish_vaqti AT TIME ZONE 'Asia/Tashkent')::date AS kun, count(*)::int AS n,
              bool_or(turi = 'majburiy') AS majburiy, bool_or(turi = 'zarur') AS zarur
         FROM eslatma_xabar
        WHERE yaratuvchi_id = $1 AND (auditoriya->>'shaxsiy') IS NOT NULL AND holat IN ('rejalangan', 'yuborildi')
          AND (yuborish_vaqti AT TIME ZONE 'Asia/Tashkent')::date BETWEEN $2::date AND $3::date
        GROUP BY 1`, [userId, dan, gacha]),
    db.query(
      `SELECT sana, count(*)::int AS n FROM navbatlar
        WHERE student_id = $1 AND sana BETWEEN $2::date AND $3::date AND status IN ('kutilmoqda', 'tasdiqlandi') GROUP BY sana`, [userId, dan, gacha]),
  ]);
  const eMap = new Map(es.map((r) => [r.kun, r]));
  const nMap = new Map(nv.map((r) => [r.sana, r.n]));
  const bugun = today();
  const kunlar = Array.from({ length: boshHafta }, () => ({ bosh: true }));
  for (let d = 1; d <= kunSoni; d++) {
    const sana = `${y}-${pad(m)}-${pad(d)}`;
    const e = eMap.get(sana);
    kunlar.push({ raqam: d, ymd: sana, bugun: sana === bugun, n: e?.n || 0, majburiy: !!e?.majburiy, zarur: !!e?.zarur, navbat: nMap.get(sana) || 0 });
  }
  const oldin = m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
  const keyin = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
  return { oy: `${y}-${pad(m)}`, oyNomi: `${OYLAR[m - 1]} ${y}`, oldin, keyin, kunlar, hafta: HAFTA };
}

/** Shaxsiy eslatmalar: tanlangan kun yoki (kun yo'q bo'lsa) kelgusi eslatmalar */
async function shaxsiyRoyxat(userId, kun) {
  const p = [userId];
  let cond;
  if (kun) { p.push(kun); cond = "(e.yuborish_vaqti AT TIME ZONE 'Asia/Tashkent')::date = $2::date AND e.holat <> 'bekor'"; }
  else cond = "e.holat = 'rejalangan'";
  const { rows } = await db.query(
    `SELECT e.id, e.turi, e.sarlavha, e.matn, e.holat, e.yuborish_vaqti FROM eslatma_xabar e
      WHERE e.yaratuvchi_id = $1 AND (e.auditoriya->>'shaxsiy') IS NOT NULL AND ${cond}
      ORDER BY e.yuborish_vaqti LIMIT 100`, p);
  return rows;
}

/** Menga kelgan eslatma va xabarlar (shaxsiy va admin yuborgan) */
async function qabulQilingan(userId, limit = 30) {
  const { rows } = await db.query(
    `SELECT e.id, e.turi, e.sarlavha, e.matn, q.yuborilgan, q.tasdiqlangan, q.takror,
            u.familiya, u.ism, (e.auditoriya->>'shaxsiy') IS NOT NULL AS shaxsiy
       FROM eslatma_xabar_qabul q JOIN eslatma_xabar e ON e.id = q.eslatma_id JOIN users u ON u.id = e.yaratuvchi_id
      WHERE q.user_id = $1 ORDER BY q.yuborilgan DESC, q.id DESC LIMIT $2`, [userId, limit]);
  return rows;
}

// ---- Admin: xabarlar ro'yxati va tafsilot ---------------------------------------------------------------------------------------------

async function xabarlar({ page = 1, size = 30, yaratuvchiId = null } = {}) {
  const { rows } = await db.query(
    `SELECT e.*, u.familiya, u.ism,
            (SELECT count(*)::int FROM eslatma_xabar_qabul q WHERE q.eslatma_id = e.id AND q.tasdiqlangan IS NOT NULL) AS tasdiqlagan,
            (SELECT nomi FROM bolimlar WHERE id = NULLIF(e.auditoriya->>'fakultet', '')::bigint) AS fakultet_nomi
       FROM eslatma_xabar e JOIN users u ON u.id = e.yaratuvchi_id
      WHERE (e.auditoriya->>'shaxsiy') IS NULL AND ($1::bigint IS NULL OR e.yaratuvchi_id = $1)
      ORDER BY e.yuborish_vaqti DESC, e.id DESC LIMIT ${size + 1} OFFSET ${(page - 1) * size}`, [yaratuvchiId]);
  return { items: rows.slice(0, size).map((e) => ({ ...e, kimga: auditoriyaMatn(e.auditoriya, e.fakultet_nomi) })), hasNext: rows.length > size };
}

async function xabarTafsilot(id, actor = null) {
  const { rows: [e] } = await db.query(
    `SELECT e.*, u.familiya, u.ism,
            (SELECT nomi FROM bolimlar WHERE id = NULLIF(e.auditoriya->>'fakultet', '')::bigint) AS fakultet_nomi
       FROM eslatma_xabar e JOIN users u ON u.id = e.yaratuvchi_id WHERE e.id = $1 AND (e.auditoriya->>'shaxsiy') IS NULL`, [id]);
  if (!e || (actor && actor.role !== 'admin' && e.yaratuvchi_id !== actor.id)) throw notFound('Xabar topilmadi');   // boshqaning xabari ko'rinmaydi
  const { rows: qabul } = await db.query(
    `SELECT q.yuborilgan, q.tasdiqlangan, q.takror, u.familiya, u.ism, u.login, u.role
       FROM eslatma_xabar_qabul q JOIN users u ON u.id = q.user_id WHERE q.eslatma_id = $1
      ORDER BY (q.tasdiqlangan IS NULL) DESC, u.familiya, u.ism LIMIT 500`, [id]);
  return { e: { ...e, kimga: auditoriyaMatn(e.auditoriya, e.fakultet_nomi) }, qabul };
}

// ---- Qabul qiluvchini qidirish (yuboruvchi doirasida) ------------------------------------------------------------------------------

/** Ism/familiya/login bo'yicha qidirish: faqat yuboruvchi xabar yubora oladigan foydalanuvchilar */
async function qidiruv(actor, text, req) {
  const t = String(text || '').trim().toLowerCase().slice(0, 60);
  if (t.length < 2 || !canSend(actor)) return [];
  const like = `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const p = [like, actor.id];
  let doira = '';
  if (actor.role === 'dekanat') {
    const sc = await userScope(actor, req);
    if (!sc.fakultetId) return [];
    p.push(sc.fakultetId, sc.bolimIds);
    doira = `AND ((u.role = 'student' AND g.fakultet_id = $3)
              OR (u.role = ANY(ARRAY['tyutor','teacher','xodim','dekanat']) AND EXISTS (SELECT 1 FROM xodim_bolim sx WHERE sx.user_id = u.id AND sx.bolim_id = ANY($4::bigint[]))))`;
  } else if (actor.role === 'tyutor') {
    p.push(actor.id);
    doira = `AND u.role = 'student' AND si.guruh IN (SELECT tg.guruh FROM tyutor_guruh tg WHERE tg.tyutor_id = $3)`;
  }
  const { rows } = await db.query(
    `SELECT u.id, u.familiya, u.ism, u.ochestva, u.login, u.role, si.guruh
       FROM users u
       LEFT JOIN student_info si ON si.user_id = u.id
       LEFT JOIN guruhlar g ON g.nomi = si.guruh
      WHERE u.status AND u.id <> $2
        AND (lower(u.login) LIKE $1 OR lower(u.familiya || ' ' || u.ism) LIKE $1 OR lower(u.ism || ' ' || u.familiya) LIKE $1)
        ${doira}
      ORDER BY u.familiya, u.ism LIMIT 15`, p);
  return rows;
}

module.exports = {
  SENDER_ROLES, canSend, cheklash, qidiruv, DEKANAT_RUXSAT,
  TURLAR, TUR_LABEL, TUR_BELGI, ROLLAR, TAKROR,
  vaqtDan, ymdOf, parseAuditoriya, recipients, auditoriyaMatn,
  create, bekor, processDue, processTakror, tick, tasdiqla, majburiyOchiq,
  oyKalendar, shaxsiyRoyxat, qabulQilingan, xabarlar, xabarTafsilot,
};
