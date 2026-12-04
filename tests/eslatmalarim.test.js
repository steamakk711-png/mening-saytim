// Eslatmalarim (kalendar/reminder), 3 daraja, auditoriyaga xabar yuborish, Telegram tasdiqlash tugmasi
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { pool, createApp, resetDb, login, request } = require('./helpers');
const { today, addDays, tashkentMs } = require('../src/lib/time');
const svc = require('../src/modules/eslatmalarim/service');
const { parseVaqt } = require('../src/modules/eslatmalarim/vaqt');
const { createBot, BTN } = require('../src/modules/telegram/bot');
const { processOutbox } = require('../src/modules/telegram/outbox');

let app; let admin; let HASH; let seq = 0; let uid = 0; let api; let bot;
let S1; let S2; let T; let D; let TE; let XR; let BL;
const U = {};
const MIN = 60_000;
const silent = { error: () => {}, log: () => {} };

async function newUser(prefix, role, { guruh = 'AT-22-02', kurs = 2, status = true, bolim = null } = {}) {
  const l = `${prefix}${++seq}`;
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (login, familiya, ism, role, parol, status) VALUES ($1, 'Test', $1, $2, $3, $4) RETURNING id`, [l, role, HASH, status]);
  if (role === 'student') await pool.query('INSERT INTO student_info (user_id, guruh, kurs) VALUES ($1, $2, $3)', [u.id, guruh, kurs]);
  if (bolim) await pool.query('INSERT INTO xodim_bolim (user_id, bolim_id, asosiy) VALUES ($1, $2, TRUE)', [u.id, bolim]);
  return { id: u.id, login: l, role };
}
const due = (id) => pool.query("UPDATE eslatma_xabar SET yuborish_vaqti = now() - interval '1 minute' WHERE id = $1", [id]);
const takrorDue = (id) => pool.query("UPDATE eslatma_xabar_qabul SET keyingi_takror = now() - interval '1 minute' WHERE eslatma_id = $1 AND keyingi_takror IS NOT NULL", [id]);
const inbox = async (userId, id) => (await pool.query('SELECT * FROM bildirishnomalar WHERE user_id = $1 AND eslatma_id = $2 ORDER BY id', [userId, id])).rows;
const qabul = async (id) => (await pool.query('SELECT * FROM eslatma_xabar_qabul WHERE eslatma_id = $1 ORDER BY user_id', [id])).rows;
const personal = (u, turi = 'oddiy', extra = {}) => svc.create({ actor: u, turi, sarlavha: `Eslatma ${++seq}`, vaqt: new Date(Date.now() + 5 * MIN), auditoriya: { shaxsiy: true }, ...extra });
const broadcast = async (turi, body, extra = {}) => svc.create({ actor: admin, turi, sarlavha: `Xabar ${++seq}`, matn: 'Matn', auditoriya: await svc.parseAuditoriya(body), ...extra });
const idsOf = async (body) => (await svc.recipients(await svc.parseAuditoriya(body))).sort((a, b) => a - b);
const sorted = (...us) => us.map((u) => u.id).sort((a, b) => a - b);
const byRole = async (role) => (await pool.query('SELECT id FROM users WHERE role = $1 AND status ORDER BY id', [role])).rows.map((r) => r.id);
const form = (agent, url, pairs) => agent.post(url).type('form').send(new URLSearchParams([['_csrf', agent.csrf], ...pairs]).toString());

function mockApi() {
  const calls = [];
  return { calls, async call(method, params = {}) { calls.push({ method, params }); return method === 'sendMessage' ? { message_id: 7 } : true; } };
}
const say = (chat, text) => bot.handleUpdate({ update_id: ++uid, message: { message_id: ++uid, chat: { id: chat, type: 'private' }, from: { id: chat }, text } });
const press = (chat, data) => bot.handleUpdate({ update_id: ++uid, callback_query: { id: `c${++uid}`, from: { id: chat }, message: { message_id: 9, chat: { id: chat, type: 'private' } }, data } });
const sentTo = (chat) => api.calls.filter((c) => c.method === 'sendMessage' && c.params.chat_id === chat);
const lastText = (chat) => api.calls.filter((c) => ['sendMessage', 'editMessageText'].includes(c.method) && c.params.chat_id === chat).at(-1)?.params.text || '';

before(async () => {
  await resetDb();
  app = createApp();
  HASH = await bcrypt.hash('parol123', 4);
  admin = (await pool.query("SELECT * FROM users WHERE login = 'admin'")).rows[0];
  const { rows: [fak] } = await pool.query("INSERT INTO bolimlar (nomi, turi) VALUES ('Test fakulteti', 'fakultet') RETURNING id");
  await pool.query("INSERT INTO guruhlar (nomi, kurs, fakultet_id) VALUES ('ZZ-01', 3, $1)", [fak.id]);
  U.fakultet = fak.id;
  const { rows: [rek] } = await pool.query("INSERT INTO bolimlar (nomi, turi) VALUES ('Rektorat', 'rektorat') RETURNING id");   // CHECK 'rektorat'ni qabul qiladi
  S1 = await newUser('s1_', 'student');
  S2 = await newUser('s2_', 'student', { guruh: 'ZZ-01', kurs: 3 });
  BL = await newUser('sbl_', 'student', { status: false });
  const { rows: [tg] } = await pool.query("SELECT id FROM bolimlar WHERE turi = 'fakultet' ORDER BY id LIMIT 1");
  T = await newUser('ty_', 'tyutor', { bolim: tg.id });
  D = await newUser('dk_', 'dekanat', { bolim: tg.id });
  TE = await newUser('te_', 'teacher', { bolim: tg.id });
  XR = await newUser('rk_', 'xodim', { bolim: rek.id });
  api = mockApi();
  bot = createBot({ api, log: silent });
});
after(() => pool.end());

// ---- parseVaqt ------------------------------------------------------------------------------------------

test('parseVaqt: ertaga/bugun va sana formatlari (Toshkent vaqti), noto\'g\'ri kiritish rad etiladi', () => {
  assert.deepEqual(parseVaqt('ertaga 09:00'), { sana: addDays(today(), 1), soat: '09:00' });
  assert.deepEqual(parseVaqt('  BUGUN   7:05 '), { sana: today(), soat: '07:05' });
  assert.deepEqual(parseVaqt('indinga 23.59'), { sana: addDays(today(), 2), soat: '23:59' });
  assert.deepEqual(parseVaqt('25.12.2099 14:30'), { sana: '2099-12-25', soat: '14:30' });
  const kelgusi = parseVaqt('01.01 10:00');
  assert.ok(kelgusi.sana >= today());
  for (const bad of ['', 'ertaga', '32.01.2030 10:00', '25.13.2030 10:00', 'ertaga 25:00', 'ertaga 10:61', '29.02.2027 10:00', 'salom']) assert.equal(parseVaqt(bad), null, bad);
});

// ---- Shaxsiy eslatma (oddiy) ------------------------------------------------------------------------

test('shaxsiy eslatma: belgilangan vaqtda bir marta keladi; oddiy darajada takrorlanmaydi', async () => {
  const id = await personal(S1, 'oddiy');
  let r = await svc.tick();
  assert.equal((await inbox(S1.id, id)).length, 0, 'vaqti kelmasdan yuborildi');
  await due(id);
  r = await svc.tick();
  assert.ok(r.yuborildi >= 1);
  const n = await inbox(S1.id, id);
  assert.equal(n.length, 1);
  assert.equal(n[0].turi, 'eslatma_oddiy');
  assert.match(n[0].sarlavha, /^🔔/);
  const e = (await pool.query('SELECT holat, qabul_soni FROM eslatma_xabar WHERE id = $1', [id])).rows[0];
  assert.deepEqual(e, { holat: 'yuborildi', qabul_soni: 1 });
  assert.equal((await qabul(id))[0].keyingi_takror, null);
  await svc.tick(); await svc.tick();
  assert.equal((await inbox(S1.id, id)).length, 1);
});

test('tekshiruvlar: o\'tgan vaqt, bo\'sh sarlavha, noto\'g\'ri daraja, 1 yildan uzoq, boshqalarga yuborish', async () => {
  const base = { actor: S1, turi: 'oddiy', sarlavha: 'x', auditoriya: { shaxsiy: true } };
  await assert.rejects(svc.create({ ...base, vaqt: new Date(Date.now() - 3600_000) }), /o'tib ketgan/);
  await assert.rejects(svc.create({ ...base, sarlavha: '  ', vaqt: new Date(Date.now() + MIN) }), /Sarlavha/);
  await assert.rejects(svc.create({ ...base, turi: 'juda-zarur', vaqt: new Date(Date.now() + MIN) }), /daraja/);
  await assert.rejects(svc.create({ ...base, vaqt: new Date(Date.now() + 400 * 24 * 3600_000) }), /1 yil/);
  await assert.rejects(svc.create({ ...base, auditoriya: { rollar: ['student'] }, vaqt: new Date(Date.now() + MIN) }), /administrator/);
  assert.throws(() => svc.vaqtDan('2030-02-31', '10:00'), /noto'g'ri/);
  assert.throws(() => svc.vaqtDan('2030-02-10', '25:00'), /noto'g'ri/);
});

// ---- Auditoriya: har guruhga alohida ----------------------------------------------------------------------

test('auditoriya: tyutor, dekanat, rektorat, talabalar alohida-alohida tanlanadi; bloklanganlar kirmaydi', async () => {
  const tyutorlar = await idsOf({ rollar: ['tyutor'] });
  assert.deepEqual(tyutorlar, await byRole('tyutor'));
  assert.ok(tyutorlar.includes(T.id) && !tyutorlar.includes(D.id) && !tyutorlar.includes(S1.id));
  const dekanat = await idsOf({ rollar: ['dekanat'] });
  assert.deepEqual(dekanat, await byRole('dekanat'));
  assert.ok(dekanat.includes(D.id) && !dekanat.includes(T.id));
  assert.deepEqual(await idsOf({ rollar: 'rektorat' }), sorted(XR));
  assert.deepEqual(await idsOf({ rollar: ['teacher'] }), await byRole('teacher'));
  const students = await idsOf({ rollar: ['student'] });
  assert.ok(students.includes(S1.id) && students.includes(S2.id));
  assert.ok(!students.includes(BL.id), 'bloklangan talaba kirdi');
  assert.ok(!students.includes(T.id));
  // talabalar filtri
  assert.deepEqual(await idsOf({ rollar: ['student'], guruh: 'ZZ-01' }), sorted(S2));
  assert.deepEqual(await idsOf({ rollar: ['student'], fakultet: String(U.fakultet) }), sorted(S2));
  assert.ok((await idsOf({ rollar: ['student'], kurs: '3' })).includes(S2.id));
  assert.ok(!(await idsOf({ rollar: ['student'], kurs: '3' })).includes(S1.id));
  // kombinatsiya va dublikat: tyutor ham rol bo'yicha, ham login bo'yicha — bir marta
  const kombi = await idsOf({ rollar: ['tyutor', 'dekanat'], logins: `${T.login}, ${S1.login.toUpperCase()}` });
  assert.deepEqual(kombi, [...new Set([...(await byRole('tyutor')), ...(await byRole('dekanat')), S1.id])].sort((a, b) => a - b));
  assert.equal(kombi.filter((x) => x === T.id).length, 1);
  // xatolar
  await assert.rejects(svc.parseAuditoriya({}), /Kamida bitta/);
  await assert.rejects(svc.parseAuditoriya({ logins: 'yoq-login' }), /topilmadi/);
  await assert.rejects(svc.parseAuditoriya({ logins: BL.login }), /topilmadi yoki bloklangan/);
});

test('xabar faqat tanlangan guruhga boradi: tyutorga yuborilsa talaba va dekanat olmaydi', async () => {
  const id = await broadcast('oddiy', { rollar: ['tyutor'] });
  await svc.tick();
  assert.equal((await inbox(T.id, id)).length, 1);
  for (const u of [S1, S2, D, TE, XR]) assert.equal((await inbox(u.id, id)).length, 0, `${u.login} olmasligi kerak edi`);
  assert.equal((await qabul(id)).length, (await byRole('tyutor')).length);
  await svc.tick();
  assert.equal((await inbox(T.id, id)).length, 1, 'takror yuborildi');
});

test('rejalashtirilgan xabar vaqti kelguncha yuborilmaydi; bekor qilinsa umuman yuborilmaydi', async () => {
  const kelajak = await broadcast('oddiy', { rollar: ['dekanat'] }, { vaqt: new Date(Date.now() + 2 * 3600_000) });
  const bekorQilinadi = await broadcast('oddiy', { rollar: ['dekanat'] }, { vaqt: new Date(Date.now() + 3600_000) });
  await svc.tick();
  assert.equal((await inbox(D.id, kelajak)).length, 0);
  await svc.bekor(admin, bekorQilinadi);
  await due(bekorQilinadi);
  await svc.tick();
  assert.equal((await inbox(D.id, bekorQilinadi)).length, 0);
  assert.equal((await pool.query('SELECT holat FROM eslatma_xabar WHERE id = $1', [bekorQilinadi])).rows[0].holat, 'bekor');
  await due(kelajak);
  await svc.tick();
  assert.equal((await inbox(D.id, kelajak)).length, 1);
});

// ---- Darajalar: zarur / majburiy --------------------------------------------------------------------------------

test('zarur: o\'qilmasa bir marta takrorlanadi; o\'qigan odamga takror yuborilmaydi', async () => {
  const id = await broadcast('zarur', { logins: `${S1.login}, ${S2.login}` });
  await svc.tick();
  assert.equal((await inbox(S1.id, id)).length, 1);
  await pool.query('UPDATE bildirishnomalar SET oqilgan = TRUE WHERE eslatma_id = $1 AND user_id = $2', [id, S2.id]);   // S2 o'qidi
  await takrorDue(id);
  await svc.tick();
  assert.equal((await inbox(S1.id, id)).length, 2);
  assert.match((await inbox(S1.id, id))[1].sarlavha, /Takroriy/);
  assert.equal((await inbox(S2.id, id)).length, 1);
  await takrorDue(id); await svc.tick();
  assert.equal((await inbox(S1.id, id)).length, 2, 'zarur ko\'pi bilan bir marta takrorlanadi');
});

test('majburiy: tasdiqlanmaguncha takrorlanadi (8 martagacha), tasdiqlansa to\'xtaydi', async () => {
  const id = await broadcast('majburiy', { logins: `${S1.login}, ${S2.login}` });
  await svc.tick();
  for (let i = 0; i < 12; i++) { await takrorDue(id); await svc.tick(); if (i === 1) await svc.tasdiqla(S2.id, id); }
  const n1 = await inbox(S1.id, id);
  assert.equal(n1.length, 1 + 8, 'S1 ga 1 ta asl + 8 takror');
  const n2 = await inbox(S2.id, id);
  assert.equal(n2.length, 3, 'S2 ikki marta takror oldi, keyin tasdiqladi');
  const q = (await qabul(id)).find((x) => x.user_id === S2.id);
  assert.ok(q.tasdiqlangan && q.keyingi_takror === null);
  assert.equal(n1[0].turi, 'eslatma_majburiy');
  assert.match(n1[0].sarlavha, /^🚨/);
});

test('majburiy eslatma saytda banner bo\'lib turadi, «Tushundim» bosilgach yo\'qoladi', async () => {
  const u = await newUser('bn_', 'student');
  const id = await broadcast('majburiy', { logins: u.login });
  await svc.tick();
  const web = await login(app, u.login);
  let page = await web.get('/bildirishnomalar');
  assert.match(page.text, /banner-majburiy/);
  assert.match(page.text, /Majburiy eslatma/);
  const r = await web.form(`/eslatmalarim/${id}/tasdiq`);
  assert.equal(r.status, 302);
  page = await web.get('/bildirishnomalar');
  assert.doesNotMatch(page.text, /banner-majburiy/);
  assert.ok((await qabul(id))[0].tasdiqlangan);
  // boshqa odamning eslatmasini tasdiqlab bo'lmaydi
  const other = await login(app, S1.login);
  const x = await other.form(`/eslatmalarim/${id}/tasdiq`);
  assert.equal(x.status, 302);
  assert.equal((await qabul(id)).length, 1);
});

// ---- Kalendar sahifasi ------------------------------------------------------------------------------------------

test('kalendar: eslatma qo\'shish, kunni tanlash, faqat o\'zinikini ko\'rish va bekor qilish', async () => {
  const a = await newUser('cal_', 'student'); const b = await newUser('cal_', 'student');
  const wa = await login(app, a.login); const wb = await login(app, b.login);
  const kun = addDays(today(), 3);
  const r = await form(wa, '/eslatmalarim', [['sana', kun], ['soat', '10:30'], ['turi', 'zarur'], ['sarlavha', 'Pasport nusxasini topshirish'], ['matn', 'Dekanat 2-xona']]);
  assert.equal(r.status, 302);
  const { rows: [e] } = await pool.query("SELECT * FROM eslatma_xabar WHERE yaratuvchi_id = $1 AND sarlavha LIKE 'Pasport%'", [a.id]);
  assert.equal(e.turi, 'zarur');
  assert.equal(new Date(e.yuborish_vaqti).getTime(), tashkentMs(kun, '10:30'), 'Toshkent vaqtida saqlanishi kerak');

  const page = await wa.get(`/eslatmalarim?oy=${kun.slice(0, 7)}&kun=${kun}`);
  assert.equal(page.status, 200);
  assert.match(page.text, /Pasport nusxasini topshirish/);
  assert.match(page.text, /<span class="cal-n">\d+<\/span>/);   // kun raqamlari ko'rinadi
  assert.match(page.text, /cal-dot z/);                          // kunda zarur eslatma belgisi
  const boshqa = await wb.get(`/eslatmalarim?oy=${kun.slice(0, 7)}&kun=${kun}`);
  assert.doesNotMatch(boshqa.text, /Pasport nusxasini topshirish/);

  await form(wb, `/eslatmalarim/${e.id}/bekor`, []);                // begona bekor qila olmaydi
  assert.equal((await pool.query('SELECT holat FROM eslatma_xabar WHERE id = $1', [e.id])).rows[0].holat, 'rejalangan');
  await form(wa, `/eslatmalarim/${e.id}/bekor`, []);
  assert.equal((await pool.query('SELECT holat FROM eslatma_xabar WHERE id = $1', [e.id])).rows[0].holat, 'bekor');
  await due(e.id); await svc.tick();
  assert.equal((await inbox(a.id, e.id)).length, 0, 'bekor qilingan eslatma yuborilmasligi kerak');

  // o'tgan sana — rad etiladi va hech narsa yaratilmaydi
  const before = (await pool.query('SELECT count(*)::int AS n FROM eslatma_xabar WHERE yaratuvchi_id = $1', [a.id])).rows[0].n;
  await form(wa, '/eslatmalarim', [['sana', addDays(today(), -2)], ['soat', '10:00'], ['turi', 'oddiy'], ['sarlavha', 'Eski']]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM eslatma_xabar WHERE yaratuvchi_id = $1', [a.id])).rows[0].n, before);
});

test('CSRF: tokensiz eslatma qo\'shib bo\'lmaydi', async () => {
  const web = await login(app, S1.login);
  const r = await web.post('/eslatmalarim').type('form').send({ sana: addDays(today(), 1), soat: '10:00', turi: 'oddiy', sarlavha: 'x' });
  assert.equal(r.status, 403);
});

// ---- Admin sahifalari va RBAC -------------------------------------------------------------------------------------

test('admin: xabar yuborish sahifasi, bir nechta guruhga yuborish, tafsilot va tasdiqlar statistikasi', async () => {
  const adm = await login(app, 'admin', 'admin12345');
  assert.equal((await adm.get('/admin/xabarlar')).status, 200);
  const yangi = await adm.get('/admin/xabarlar/yangi');
  assert.equal(yangi.status, 200);
  assert.match(yangi.text, /Rektorat/);

  const r = await form(adm, '/admin/xabarlar', [['rollar', 'tyutor'], ['rollar', 'rektorat'], ['turi', 'majburiy'], ['sarlavha', 'Majlis soat 15:00'], ['matn', 'Katta zal'], ['yuborish', 'hozir']]);
  assert.equal(r.status, 302);
  const id = Number(r.headers.location.split('/').pop());
  await svc.tick();
  assert.deepEqual((await qabul(id)).map((x) => x.user_id).sort((a, b) => a - b), [...new Set([...(await byRole('tyutor')), XR.id])].sort((a, b) => a - b));
  await svc.tasdiqla(T.id, id);
  const det = await adm.get(`/admin/xabarlar/${id}`);
  assert.equal(det.status, 200);
  assert.match(det.text, /Majlis soat 15:00/);
  assert.match(det.text, /tasdiqlagan: 1/);
  assert.match(det.text, /kutilmoqda/);
  assert.match((await adm.get('/admin/xabarlar')).text, /Tyutorlar, Rektorat/);

  // rejalashtirish va bekor qilish
  const kun = addDays(today(), 2);
  const r2 = await form(adm, '/admin/xabarlar', [['rollar', 'dekanat'], ['turi', 'oddiy'], ['sarlavha', 'Ertangi uchrashuv'], ['yuborish', 'vaqt'], ['sana', kun], ['soat', '09:00']]);
  const id2 = Number(r2.headers.location.split('/').pop());
  const e2 = (await pool.query('SELECT holat, yuborish_vaqti FROM eslatma_xabar WHERE id = $1', [id2])).rows[0];
  assert.equal(e2.holat, 'rejalangan');
  assert.equal(new Date(e2.yuborish_vaqti).getTime(), tashkentMs(kun, '09:00'));
  await form(adm, `/admin/xabarlar/${id2}/bekor`, []);
  assert.equal((await pool.query('SELECT holat FROM eslatma_xabar WHERE id = $1', [id2])).rows[0].holat, 'bekor');

  // auditoriya tanlanmasa — xato, yaratilmaydi
  const n0 = (await pool.query('SELECT count(*)::int AS n FROM eslatma_xabar')).rows[0].n;
  await form(adm, '/admin/xabarlar', [['turi', 'oddiy'], ['sarlavha', 'Hech kimga']]);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM eslatma_xabar')).rows[0].n, n0);
});

test('RBAC: xabar yuborish sahifalari faqat administratorga; talaba/tyutor/dekanat 403', async () => {
  for (const u of [S1, T, D, TE]) {
    const web = await login(app, u.login);
    assert.equal((await web.get('/admin/xabarlar')).status, 403, u.login);
    assert.equal((await web.get('/admin/xabarlar/yangi')).status, 403, u.login);
    const r = await form(web, '/admin/xabarlar', [['rollar', 'student'], ['turi', 'majburiy'], ['sarlavha', 'Soxta xabar']]);
    assert.equal(r.status, 403, u.login);
    assert.equal((await web.get('/eslatmalarim')).status, 200, `${u.login}: o'z kalendari ochilishi kerak`);
  }
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM eslatma_xabar WHERE sarlavha = 'Soxta xabar'")).rows[0].n, 0);
  assert.equal((await request(app).get('/eslatmalarim')).status, 302);
});

test('bitta xabar xato bersa boshqalar yuboriladi (3 urinishdan keyin "xato")', async () => {
  const bad = await broadcast('oddiy', { rollar: ['dekanat'] });
  const good = await broadcast('oddiy', { rollar: ['tyutor'] });
  await pool.query(`CREATE OR REPLACE FUNCTION es2_fail() RETURNS trigger AS $$
    BEGIN IF NEW.user_id = ${D.id} AND NEW.eslatma_id IS NOT NULL THEN RAISE EXCEPTION 'sinov xatosi'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
  await pool.query('CREATE TRIGGER es2_fail BEFORE INSERT ON bildirishnomalar FOR EACH ROW EXECUTE FUNCTION es2_fail()');
  const log = console.error; console.error = () => {};
  try {
    await due(bad); await due(good);
    const r = await svc.processDue();
    assert.ok(r.xato >= 1);
    assert.equal((await inbox(T.id, good)).length, 1);
    assert.equal((await inbox(D.id, bad)).length, 0);
    for (let i = 0; i < 2; i++) {
      await pool.query("UPDATE eslatma_xabar SET updated_at = now() - interval '10 minutes' WHERE id = $1", [bad]);
      await svc.processDue();
    }
    const e = (await pool.query('SELECT holat, urinishlar, xato FROM eslatma_xabar WHERE id = $1', [bad])).rows[0];
    assert.equal(e.holat, 'xato'); assert.equal(e.urinishlar, 3); assert.match(e.xato, /sinov xatosi/);
  } finally {
    console.error = log;
    await pool.query('DROP TRIGGER es2_fail ON bildirishnomalar');
    await pool.query('DROP FUNCTION es2_fail()');
  }
});

test('parallel ishlovchilar bir xabarni ikki marta yubormaydi', async () => {
  const id = await broadcast('oddiy', { rollar: ['teacher'] });
  await due(id);
  await Promise.all([svc.processDue(), svc.processDue(), svc.processDue()]);
  assert.equal((await inbox(TE.id, id)).length, 1);
  assert.equal((await qabul(id)).length, (await byRole('teacher')).length);
});

// ---- Telegram -----------------------------------------------------------------------------------------------------------------

async function connect(chat, u) { await say(chat, '/start'); await say(chat, u.login); await say(chat, 'parol123'); assert.match(lastText(chat), /Xush kelibsiz/); }

test('Telegram: zarur/majburiy xabarda tasdiqlash tugmasi bor; bosilsa takrorlash to\'xtaydi; oddiyda tugma yo\'q', async () => {
  const u = await newUser('tgm_', 'student');
  await connect(5001, u);
  const oddiy = await broadcast('oddiy', { logins: u.login });
  const majburiy = await broadcast('majburiy', { logins: u.login });
  const zarur = await broadcast('zarur', { logins: u.login });
  await svc.tick();
  api.calls.length = 0;
  await processOutbox(api);
  const msgs = sentTo(5001);
  const byEslatma = (id) => msgs.filter((m) => m.params.reply_markup?.inline_keyboard?.flat().some((b) => b.callback_data === `ek:${id}`));
  assert.equal(byEslatma(majburiy).length, 1);
  assert.equal(byEslatma(zarur).length, 1);
  assert.equal(byEslatma(oddiy).length, 0);
  assert.match(byEslatma(majburiy)[0].params.text, /🚨/);

  api.calls.length = 0;
  await press(5001, `ek:${majburiy}`);
  assert.ok((await qabul(majburiy))[0].tasdiqlangan);
  assert.ok(api.calls.some((c) => c.method === 'editMessageReplyMarkup'));
  assert.match(lastText(5001), /Tasdiqlandi/);
  await takrorDue(majburiy); await svc.tick();
  assert.equal((await inbox(u.id, majburiy)).length, 1);
  // boshqa odamning eslatmasini tasdiqlab bo'lmaydi
  const other = await newUser('tgo_', 'student');
  await connect(5002, other);
  await press(5002, `ek:${zarur}`);
  assert.ok(!(await qabul(zarur))[0].tasdiqlangan);
});

test('Telegram: botdan eslatma qo\'yish (matn -> vaqt -> daraja), ro\'yxat va o\'chirish', async () => {
  const u = await newUser('tge_', 'tyutor', { bolim: (await pool.query("SELECT id FROM bolimlar WHERE turi = 'fakultet' ORDER BY id LIMIT 1")).rows[0].id });
  await connect(5010, u);
  await say(5010, BTN.eslatma);
  assert.match(lastText(5010), /yo'q/);
  await press(5010, 'en');
  assert.match(lastText(5010), /Nima haqida/);
  await say(5010, 'Hisobotni topshirish');
  assert.match(lastText(5010), /Qachon/);
  await say(5010, 'tushunarsiz vaqt');
  assert.match(lastText(5010), /tushunmadim/i);
  await say(5010, 'ertaga 09:00');
  assert.match(lastText(5010), /Darajani tanlang/);
  await press(5010, 'el:m');
  assert.match(lastText(5010), /Eslatma qo'yildi/);
  const { rows: [e] } = await pool.query('SELECT * FROM eslatma_xabar WHERE yaratuvchi_id = $1', [u.id]);
  assert.equal(e.turi, 'majburiy');
  assert.equal(e.sarlavha, 'Hisobotni topshirish');
  assert.equal(new Date(e.yuborish_vaqti).getTime(), tashkentMs(addDays(today(), 1), '09:00'));
  assert.deepEqual(e.auditoriya, { shaxsiy: true });

  await say(5010, BTN.eslatma);
  assert.ok(sentTo(5010).some((m) => /Hisobotni topshirish/.test(m.params.text)));
  await press(5010, `ec:${e.id}`);
  assert.equal((await pool.query('SELECT holat FROM eslatma_xabar WHERE id = $1', [e.id])).rows[0].holat, 'bekor');
  // eskirgan sessiyada daraja tugmasi ishlamaydi
  await press(5010, 'el:o');
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM eslatma_xabar WHERE yaratuvchi_id = $1', [u.id])).rows[0].n, 1);
});

test('sistemali navbat eslatmalari bilan birga ishlaydi: umumiy scheduler tick xabarlarni ham yuboradi', async () => {
  const eslatma = require('../src/modules/eslatma/service');
  const id = await personal(S2, 'oddiy');
  await due(id);
  eslatma.resetState();
  const r = await eslatma.tick({ forceSync: true });
  assert.ok(r.xabarlar && r.xabarlar.yuborildi >= 1);
  assert.equal((await inbox(S2.id, id)).length, 1);
  // cron endpoint ham shuni ishga tushiradi
  const c = await request(app).post('/internal/cron/eslatmalar').set('X-Cron-Secret', 'test-cron');
  assert.equal(c.status, 200);
  assert.ok('xabarlar' in c.body);
});

test('veb: bildirishnomalar ro\'yxatida zarur/majburiy xabar uchun «Tushundim» tugmasi', async () => {
  const u = await newUser('lst_', 'student');
  const id = await broadcast('zarur', { logins: u.login });
  await svc.tick();
  const web = await login(app, u.login);
  const page = await web.get('/bildirishnomalar');
  assert.match(page.text, new RegExp(`/eslatmalarim/${id}/tasdiq`));
  await web.form(`/eslatmalarim/${id}/tasdiq`);
  assert.doesNotMatch((await web.get('/bildirishnomalar')).text, new RegExp(`/eslatmalarim/${id}/tasdiq`));
});
