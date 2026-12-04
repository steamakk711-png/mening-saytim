// Avtomatik eslatmalar: rejalashtirish, yuborish, takrorlanmaslik, bekor qilish, xatolar, bildirishnomalar UI
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { request, pool, createApp, resetDb, login, userId } = require('./helpers');
const { today, addDays, isoDow, tashkentMs } = require('../src/lib/time');
const qabul = require('../src/modules/qabul/service');
const { bandQilish } = require('../src/modules/navbat/booking');
const st = require('../src/modules/navbat/status');
const { notify } = require('../src/modules/navbat/notify');
const { getSettings, saveSettings, resetSettingsCache } = require('../src/lib/settings');
const eslatma = require('../src/modules/eslatma/service');

let app; let admin; let X; let B; let MT; let HASH; let SANA; let seq = 0;
const fakeReq = {};
const HOUR = 3600_000;

const nextDow = (dow, minOffset = 3) => {
  let d = addDays(today(), minOffset);
  while (isoDow(d) !== dow) d = addDays(d, 1);
  return d;
};

async function newStudent(prefix = 'tl') {
  const l = `${prefix}${++seq}`;
  const { rows: [u] } = await pool.query(
    "INSERT INTO users (login, familiya, ism, role, parol) VALUES ($1, 'Test', $1, 'student', $2) RETURNING id", [l, HASH]);
  await pool.query("INSERT INTO student_info (user_id, guruh, kurs) VALUES ($1, 'AT-22-02', 2)", [u.id]);
  return u.id;
}

/** Talaba yaratib, berilgan slotga yozadi */
async function book(slot = 1, studentId = null) {
  const sid = studentId || await newStudent();
  const nav = await bandQilish({ studentId: sid, qabulVaqtiId: QV, sana: SANA, navbatRaqami: slot, murojaatTuriId: MT });
  return { sid, nav };
}
let QV;

const jobs = async (navId) => (await pool.query(
  'SELECT * FROM reminder_jobs WHERE bogliq_id = $1 ORDER BY oldin_daq DESC NULLS LAST, id', [navId])).rows;
const makeDue = (navId) => pool.query(
  "UPDATE reminder_jobs SET yuborish_vaqti = now() - interval '1 minute' WHERE bogliq_id = $1 AND holat = 'kutmoqda'", [navId]);
const inbox = async (uid, turi = 'eslatma') => (await pool.query(
  'SELECT * FROM bildirishnomalar WHERE user_id = $1 AND turi = $2 ORDER BY id', [uid, turi])).rows;
const startOf = (nav) => tashkentMs(SANA, nav.boshlanish);

async function resetEslatmaSettings() {
  await pool.query("DELETE FROM sozlamalar WHERE kalit LIKE 'eslatma_%' OR kalit = 'tasdiqlash_rejimi'");
  await pool.query(`INSERT INTO sozlamalar (kalit, qiymat) VALUES ('eslatma_yoqilgan','true'),('eslatma_navbat','true'),
    ('eslatma_kutish','true'),('eslatma_oldin_soat','[24, 1]'),('eslatma_kutish_soat','24')`);
  resetSettingsCache();
}

before(async () => {
  await resetDb();
  app = createApp();
  HASH = await bcrypt.hash('parol123', 4);
  admin = (await pool.query("SELECT * FROM users WHERE login = 'admin'")).rows[0];
  B = (await pool.query("SELECT id FROM bolimlar WHERE nomi = 'AT dekanati'")).rows[0].id;
  MT = (await pool.query('SELECT id FROM murojaat_turlari WHERE bolim_id = $1 LIMIT 1', [B])).rows[0].id;
  const { rows: [u] } = await pool.query(
    "INSERT INTO users (login, familiya, ism, role, parol) VALUES ('xodim_es', 'Xodim', 'Eslatma', 'teacher', $1) RETURNING id", [HASH]);
  await pool.query('INSERT INTO xodim_bolim (user_id, bolim_id, asosiy) VALUES ($1, $2, TRUE)', [u.id, B]);
  X = { id: u.id, role: 'teacher' };
  await pool.query('DELETE FROM qabul_vaqti WHERE xodim_id = $1', [X.id]);
  QV = await qabul.createShablon(admin, { xodim_id: X.id, bolim_id: B, hafta_kuni: 2, start_time: '09:00', end_time: '12:00', slot_min: 5, max_navbat: 36 }, fakeReq);
  SANA = nextDow(2);
  await resetEslatmaSettings();
});
after(() => pool.end());

test('band qilinganda 24 soat va 1 soat oldingi eslatmalar rejalashtiriladi', async () => {
  const { nav } = await book(1);
  const j = await jobs(nav.id);
  assert.equal(j.length, 2);
  assert.deepEqual(j.map((x) => x.oldin_daq), [1440, 60]);
  assert.ok(j.every((x) => x.holat === 'kutmoqda' && x.turi === 'navbat_oldin'));
  assert.equal(new Date(j[0].yuborish_vaqti).getTime(), startOf(nav) - 24 * HOUR);
  assert.equal(new Date(j[1].yuborish_vaqti).getTime(), startOf(nav) - HOUR);
});

test('muddati kelgan eslatma talabaga bir marta yuboriladi, takror yuborilmaydi', async () => {
  const { sid, nav } = await book(2);
  await makeDue(nav.id);
  const r1 = await eslatma.processDue();
  assert.equal(r1.yuborildi, 2);
  const msgs = await inbox(sid);
  assert.equal(msgs.length, 2);
  assert.match(msgs.map((m) => m.matn).join('\n'), /24 soat qoldi/);
  assert.match(msgs.map((m) => m.matn).join('\n'), /1 soat qoldi/);
  assert.equal(msgs[0].sarlavha, 'Navbat eslatmasi');
  assert.equal(msgs[0].oqilgan, false);

  // qayta ishga tushirish / sinxronlash — yangi xabar yaratmaydi
  const r2 = await eslatma.processDue();
  assert.equal(r2.yuborildi, 0);
  await eslatma.syncAll();
  await eslatma.processDue();
  assert.equal((await inbox(sid)).length, 2);
  assert.equal((await jobs(nav.id)).filter((x) => x.holat === 'yuborildi').length, 2);
});

test('parallel ishlovchilar bir eslatmani ikki marta yubormaydi', async () => {
  const { sid, nav } = await book(3);
  await makeDue(nav.id);
  await Promise.all([eslatma.processDue(), eslatma.processDue(), eslatma.processDue()]);
  assert.equal((await inbox(sid)).length, 2);
});

test('eslatmalar jarayon qayta ishga tushganda ham saqlanadi (xotirada emas)', async () => {
  const { sid, nav } = await book(4);
  eslatma.resetState();                        // "restart": xotiradagi hamma holat yo'qoladi
  resetSettingsCache();
  assert.equal((await jobs(nav.id)).length, 2);
  await makeDue(nav.id);
  await eslatma.tick({ forceSync: true });
  assert.equal((await inbox(sid)).length, 2);
});

test('talaba bekor qilsa eslatmalar bekor bo\'ladi va yuborilmaydi', async () => {
  const { sid, nav } = await book(5);
  await st.cancelByStudent({ student: { id: sid }, navbatId: nav.id, sabab: 'sinov', req: fakeReq });
  assert.ok((await jobs(nav.id)).every((x) => x.holat === 'bekor'));
  await pool.query("UPDATE reminder_jobs SET yuborish_vaqti = now() - interval '1 minute' WHERE bogliq_id = $1", [nav.id]);
  await eslatma.processDue();
  assert.equal((await inbox(sid)).length, 0);
});

test('xodim/admin bekor qilsa yoki rad etsa eslatmalar bekor bo\'ladi', async () => {
  const { sid, nav } = await book(6);
  await st.changeStatus({ actor: admin, navbatId: nav.id, yangi: 'bekor_qilindi', izoh: 'xodim kasal', req: fakeReq });
  assert.ok((await jobs(nav.id)).every((x) => x.holat === 'bekor'));
  const h = (await inbox(sid, 'holat')).map((m) => m.matn).join('\n');
  assert.match(h, /bekor qilindi/);
});

test('yakunlangan navbat uchun (hook'+'siz o\'zgargan bo\'lsa ham) yuborish oldidan qayta tekshiriladi', async () => {
  const { sid, nav } = await book(7);
  await pool.query("UPDATE navbatlar SET status = 'qabul_qilindi' WHERE id = $1", [nav.id]);   // to'g'ridan-to'g'ri SQL
  await makeDue(nav.id);
  const r = await eslatma.processDue();
  assert.equal(r.yuborildi, 0);
  assert.equal((await inbox(sid)).length, 0);
  assert.ok((await jobs(nav.id)).every((x) => x.holat === 'bekor'));
});

test('navbat vaqti o\'zgarsa eski eslatmalar bekor qilinib yangi vaqtga qayta rejalashtiriladi', async () => {
  const { nav } = await book(8);
  const eski = await jobs(nav.id);
  await pool.query('UPDATE navbatlar SET sana = sana + 7 WHERE id = $1', [nav.id]);
  await eslatma.syncNavbat(pool, nav.id);
  const j = await jobs(nav.id);
  assert.equal(j.length, 4);
  assert.equal(j.filter((x) => x.holat === 'bekor').length, 2);
  const yangi = j.filter((x) => x.holat === 'kutmoqda');
  assert.equal(yangi.length, 2);
  const start = tashkentMs(addDays(SANA, 7), nav.boshlanish);
  assert.deepEqual(yangi.map((x) => new Date(x.yuborish_vaqti).getTime()).sort((a, b) => a - b), [start - 24 * HOUR, start - HOUR]);
  assert.ok(eski.every((x) => !yangi.some((y) => y.id === x.id)));
});

test('eskirgan (vaqti o\'zgargan) eslatma yuborish oldidan aniqlanadi', async () => {
  const { sid, nav } = await book(9);
  await pool.query('UPDATE navbatlar SET sana = sana + 7 WHERE id = $1', [nav.id]);   // sync chaqirilmadi
  await makeDue(nav.id);
  const r = await eslatma.processDue();
  assert.equal(r.yuborildi, 0);
  assert.equal((await inbox(sid)).length, 0);
});

test('admin eslatma vaqtlarini o\'zgartirsa rejalashtirilganlari yangilanadi', async () => {
  const { nav } = await book(10);
  await saveSettings({ eslatma_oldin_soat: [48, 2] });
  await eslatma.syncAll();
  const j = (await jobs(nav.id)).filter((x) => x.holat === 'kutmoqda');
  assert.deepEqual(j.map((x) => x.oldin_daq).sort((a, b) => b - a), [2880, 120]);
  await resetEslatmaSettings();
  await eslatma.syncAll();
  assert.deepEqual((await jobs(nav.id)).filter((x) => x.holat === 'kutmoqda').map((x) => x.oldin_daq).sort((a, b) => b - a), [1440, 60]);
});

test('eslatmalar o\'chirilgan bo\'lsa yuborilmaydi; tur bo\'yicha ham o\'chiriladi', async () => {
  const { sid, nav } = await book(11);
  await makeDue(nav.id);
  await saveSettings({ eslatma_yoqilgan: false });
  assert.equal((await eslatma.processDue()).ochirilgan, true);
  assert.equal((await inbox(sid)).length, 0);
  await saveSettings({ eslatma_yoqilgan: true, eslatma_navbat: false });
  await eslatma.processDue();
  assert.equal((await inbox(sid)).length, 0);
  await resetEslatmaSettings();
  await eslatma.processDue();
  assert.equal((await inbox(sid)).length, 2);
});

test('bitta eslatma xato bersa tizim to\'xtamaydi, xato yoziladi, 3 urinishdan keyin "xato"', async () => {
  const bad = await book(12);
  const good = await book(13);
  await pool.query(`CREATE OR REPLACE FUNCTION es_test_fail() RETURNS trigger AS $$
    BEGIN IF NEW.user_id = ${bad.sid} AND NEW.turi = 'eslatma' THEN RAISE EXCEPTION 'sinov xatosi'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await pool.query('CREATE TRIGGER es_test_fail BEFORE INSERT ON bildirishnomalar FOR EACH ROW EXECUTE FUNCTION es_test_fail()');
  const log = console.error; console.error = () => {};
  try {
    await makeDue(bad.nav.id); await makeDue(good.nav.id);
    const r = await eslatma.processDue();
    assert.ok(r.xato >= 1);
    assert.equal(r.yuborildi, 2);                               // yaxshi talabaning ikkala eslatmasi ketdi
    assert.equal((await inbox(good.sid)).length, 2);
    assert.equal((await inbox(bad.sid)).length, 0);
    let j = await jobs(bad.nav.id);
    assert.ok(j.every((x) => x.holat === 'kutmoqda' && x.urinishlar === 1 && /sinov xatosi/.test(x.xato)));

    for (let i = 0; i < 2; i++) { await makeDue(bad.nav.id); await eslatma.processDue(); }
    j = await jobs(bad.nav.id);
    assert.ok(j.every((x) => x.holat === 'xato' && x.urinishlar === 3));
  } finally {
    console.error = log;
    await pool.query('DROP TRIGGER es_test_fail ON bildirishnomalar');
    await pool.query('DROP FUNCTION es_test_fail()');
  }
});

test('eslatma rejalashtirish xatosi bronni buzmaydi', async () => {
  await pool.query(`CREATE OR REPLACE FUNCTION es_test_fail2() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'jadval ishlamayapti'; END $$ LANGUAGE plpgsql`);
  await pool.query('CREATE TRIGGER es_test_fail2 BEFORE INSERT ON reminder_jobs FOR EACH ROW EXECUTE FUNCTION es_test_fail2()');
  const log = console.error; console.error = () => {};
  try {
    const { sid, nav } = await book(14);
    const { rows } = await pool.query('SELECT status FROM navbatlar WHERE id = $1', [nav.id]);
    assert.equal(rows.length, 1);
    assert.equal((await inbox(sid, 'navbat')).length, 1);       // band qilish xabari bor
    assert.equal((await jobs(nav.id)).length, 0);
  } finally {
    console.error = log;
    await pool.query('DROP TRIGGER es_test_fail2 ON reminder_jobs');
    await pool.query('DROP FUNCTION es_test_fail2()');
  }
});

test('qo\'lda tasdiqlash rejimi: ko\'rib chiqilmagan navbat xodimga eslatiladi, tasdiqlansa bekor bo\'ladi', async () => {
  await saveSettings({ tasdiqlash_rejimi: 'qolda' });
  try {
    const a = await book(15);
    const b = await book(16);
    const ja = (await jobs(a.nav.id)).find((x) => x.turi === 'navbat_kutish');
    assert.ok(ja, 'kutish eslatmasi yaratilmadi');
    assert.equal(ja.user_id, X.id);

    await st.changeStatus({ actor: admin, navbatId: b.nav.id, yangi: 'tasdiqlandi', izoh: '', req: fakeReq });
    assert.equal((await jobs(b.nav.id)).find((x) => x.turi === 'navbat_kutish').holat, 'bekor');

    await makeDue(a.nav.id); await makeDue(b.nav.id);
    await eslatma.processDue();
    const x = await inbox(X.id);
    assert.equal(x.length, 1);
    assert.match(x[0].matn, new RegExp(`№${a.nav.navbat_raqami}`));
    assert.equal(x[0].sarlavha, 'Ko\'rib chiqilmagan navbat');
  } finally {
    await resetEslatmaSettings();
  }
});

// ---- Bildirishnomalar sahifasi, RBAC, admin sozlamalari ------------------------------

test('foydalanuvchi faqat o\'z bildirishnomalarini ko\'radi va o\'qilgan qiladi', async () => {
  const t1 = await userId('talaba1');
  const t2 = await userId('talaba2');
  await notify(pool, t1, 'Birinchi talabaga maxfiy xabar', { sarlavha: 'T1', turi: 'tizim' });
  await notify(pool, t2, 'Ikkinchi talabaga maxfiy xabar', { sarlavha: 'T2', turi: 'tizim' });

  const a1 = await login(app, 'talaba1');
  const page = await a1.get('/bildirishnomalar');
  assert.equal(page.status, 200);
  assert.match(page.text, /Birinchi talabaga maxfiy xabar/);
  assert.doesNotMatch(page.text, /Ikkinchi talabaga maxfiy xabar/);
  assert.match(page.text, /class="bell-n"/);                    // o'qilmaganlar soni

  // boshqaning bildirishnomasini o'qilgan qilib bo'lmaydi
  const { rows: [other] } = await pool.query("SELECT id FROM bildirishnomalar WHERE user_id = $1 AND sarlavha = 'T2'", [t2]);
  const r = await a1.form(`/bildirishnomalar/${other.id}/oqildi`);
  assert.ok([302, 404].includes(r.status));
  assert.equal((await pool.query('SELECT oqilgan FROM bildirishnomalar WHERE id = $1', [other.id])).rows[0].oqilgan, false);

  // barchasini o'qilgan — faqat o'zinikini
  const all = await a1.form('/bildirishnomalar/oqildi');
  assert.equal(all.status, 302);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM bildirishnomalar WHERE user_id = $1 AND NOT oqilgan', [t1])).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM bildirishnomalar WHERE user_id = $1 AND NOT oqilgan', [t2])).rows[0].n, 1);
  const after1 = await a1.get('/bildirishnomalar');
  assert.doesNotMatch(after1.text, /class="bell-n"/);
});

test('bildirishnomalar sahifasi login talab qiladi, CSRFsiz POST rad etiladi', async () => {
  const anon = await request(app).get('/bildirishnomalar');
  assert.equal(anon.status, 302);
  assert.match(anon.headers.location, /login/);
  const a = await login(app, 'talaba1');
  const r = await a.post('/bildirishnomalar/oqildi').type('form').send({});
  assert.equal(r.status, 403);
});

test('admin: eslatmalar tarixi faqat administratorga; boshqalarga 403', async () => {
  const adm = await login(app, 'admin', 'admin12345');
  const r = await adm.get('/admin/eslatmalar');
  assert.equal(r.status, 200);
  assert.match(r.text, /Eslatmalar tarixi/);
  assert.equal((await adm.get('/admin/eslatmalar?holat=xato&turi=navbat_oldin')).status, 200);
  for (const who of ['talaba1', 'karimova', 'dekan_at']) {
    const a = await login(app, who);
    assert.equal((await a.get('/admin/eslatmalar')).status, 403, who);
  }
});

test('admin sozlamalari: eslatma maydonlari saqlanadi, noto\'g\'ri qiymat rad etiladi', async () => {
  const adm = await login(app, 'admin', 'admin12345');
  const s = await getSettings();
  const base = {
    yozilish_oynasi_kun: s.yozilish_oynasi_kun, bugun_yopilish_daq: s.bugun_yopilish_daq, max_faol_bron: s.max_faol_bron,
    bekor_muddati_soat: s.bekor_muddati_soat, kelmadi_chegara: s.kelmadi_chegara, kelmadi_davr_kun: s.kelmadi_davr_kun,
    kelmadi_taqiq_kun: s.kelmadi_taqiq_kun, tasdiqlash_rejimi: s.tasdiqlash_rejimi, eslatma_forma: '1',
  };
  let r = await adm.form('/admin/sozlamalar', { ...base, eslatma_yoqilgan: '1', eslatma_navbat: '1', eslatma_oldin_soat: '12, 3, 12', eslatma_kutish_soat: '6' });
  assert.equal(r.status, 302);
  let n = await getSettings();
  assert.deepEqual(n.eslatma_oldin_soat, [12, 3]);
  assert.equal(n.eslatma_kutish_soat, 6);
  assert.equal(n.eslatma_navbat, true);
  assert.equal(n.eslatma_kutish, false);                           // belgilanmagan checkbox

  r = await adm.form('/admin/sozlamalar', { ...base, eslatma_yoqilgan: '1', eslatma_oldin_soat: '24, abc', eslatma_kutish_soat: '6' });
  assert.equal(r.status, 302);
  assert.deepEqual((await getSettings()).eslatma_oldin_soat, [12, 3]);   // o'zgarmadi
  const page = await adm.get('/admin/sozlamalar');
  assert.match(page.text, /eslatma_oldin_soat/);
  assert.match(page.text, /Noto&#x27;g&#x27;ri qiymatlar|Noto'g'ri qiymatlar/);

  // eski forma (eslatma maydonlarisiz) eslatma sozlamalariga tegmaydi
  const { eslatma_forma, ...eski } = base;
  void eslatma_forma;
  r = await adm.form('/admin/sozlamalar', eski);
  assert.equal(r.status, 302);
  assert.deepEqual((await getSettings()).eslatma_oldin_soat, [12, 3]);
  await resetEslatmaSettings();
});

test('cron: /internal/cron/eslatmalar maxfiy kalitsiz ishlamaydi', async () => {
  assert.equal((await request(app).post('/internal/cron/eslatmalar')).status, 401);
  const r = await request(app).post('/internal/cron/eslatmalar').set('X-Cron-Secret', 'test-cron');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});
