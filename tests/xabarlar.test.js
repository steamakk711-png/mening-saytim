// Xabar yuborish doirasi: kim kimga yubora oladi (admin / dekanat / tyutor), dekan va zamdekan alohida,
// bitta talabaga, hammaga, o'ziga nusxa, yuboruvchi imzosi
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { pool, createApp, resetDb, login } = require('./helpers');
const svc = require('../src/modules/eslatmalarim/service');

let app; let HASH; let seq = 0;
let FA; let FB; let dekan; let zam; let dekanB; let tyutor; let tyutorB; let sa1; let sa2; let sb1; let teacherA;
const form = (agent, url, pairs) => agent.post(url).type('form').send(new URLSearchParams([['_csrf', agent.csrf], ...pairs]).toString());
const inbox = async (userId, id) => (await pool.query('SELECT * FROM bildirishnomalar WHERE user_id = $1 AND eslatma_id = $2', [userId, id])).rows;

async function newUser(prefix, role, { guruh = null, kurs = 1, bolim = null, lavozim = null } = {}) {
  const l = `${prefix}${++seq}`;
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (login, familiya, ism, role, parol, status) VALUES ($1, 'Test', 'Ism', $2, $3, TRUE) RETURNING id`, [l, role, HASH]);
  if (role === 'student') await pool.query('INSERT INTO student_info (user_id, guruh, kurs) VALUES ($1, $2, $3)', [u.id, guruh, kurs]);
  if (bolim) await pool.query('INSERT INTO xodim_bolim (user_id, bolim_id, lavozim, asosiy) VALUES ($1, $2, $3, TRUE)', [u.id, bolim, lavozim]);
  if (role === 'dekanat') await pool.query('INSERT INTO dekanat_user_info (user_id, lavozim) VALUES ($1, $2)', [u.id, lavozim]);
  return { id: u.id, login: l, role };
}
const send = async (actor, body, extra = {}) => {
  const spec = await svc.parseAuditoriya(body);
  return svc.create({ actor, turi: 'oddiy', sarlavha: `Xabar ${++seq}`, matn: 'Dekanatga kelib keting', auditoriya: spec, ...extra });
};
const idsFor = async (actor, body) => (await svc.recipients(await svc.cheklash(actor, await svc.parseAuditoriya(body)))).sort((a, b) => a - b);
const sorted = (...us) => us.map((u) => u.id).sort((a, b) => a - b);

before(async () => {
  await resetDb();
  app = createApp();
  HASH = await bcrypt.hash('parol123', 4);
  FA = (await pool.query("INSERT INTO bolimlar (nomi, turi) VALUES ('A fakulteti', 'fakultet') RETURNING id")).rows[0].id;
  FB = (await pool.query("INSERT INTO bolimlar (nomi, turi) VALUES ('B fakulteti', 'fakultet') RETURNING id")).rows[0].id;
  const DA = (await pool.query("INSERT INTO bolimlar (nomi, turi, parent_id) VALUES ('A dekanati', 'dekanat', $1) RETURNING id", [FA])).rows[0].id;
  const DB = (await pool.query("INSERT INTO bolimlar (nomi, turi, parent_id) VALUES ('B dekanati', 'dekanat', $1) RETURNING id", [FB])).rows[0].id;
  await pool.query("INSERT INTO guruhlar (nomi, kurs, fakultet_id) VALUES ('XA-01', 1, $1), ('XA-02', 2, $1), ('XB-01', 1, $2)", [FA, FB]);
  dekan = await newUser('dk_', 'dekanat', { bolim: DA, lavozim: 'Dekan' });
  zam = await newUser('zm_', 'dekanat', { bolim: DA, lavozim: "Dekan o'rinbosari" });
  dekanB = await newUser('dkb_', 'dekanat', { bolim: DB, lavozim: 'Dekan' });
  tyutor = await newUser('ty_', 'tyutor', { bolim: DA });
  tyutorB = await newUser('tyb_', 'tyutor', { bolim: DB });
  teacherA = await newUser('te_', 'teacher', { bolim: DA });
  sa1 = await newUser('sa1_', 'student', { guruh: 'XA-01' });
  sa2 = await newUser('sa2_', 'student', { guruh: 'XA-02', kurs: 2 });
  sb1 = await newUser('sb1_', 'student', { guruh: 'XB-01' });
  await pool.query("INSERT INTO tyutor_guruh (tyutor_id, guruh) VALUES ($1, 'XA-01'), ($2, 'XB-01')", [tyutor.id, tyutorB.id]);
});
after(() => pool.end());

test('dekan va zamdekan alohida tanlanadi (lavozim bo\'yicha), boshqa fakultet dekani kirmaydi', async () => {
  assert.deepEqual(await idsFor(dekan, { rollar: ['dekan'] }), sorted(dekan));
  assert.deepEqual(await idsFor(dekan, { rollar: ['zamdekan'] }), sorted(zam));
  assert.deepEqual(await idsFor(dekan, { rollar: ['dekan', 'zamdekan'] }), sorted(dekan, zam));
  const admin = (await pool.query("SELECT * FROM users WHERE login = 'admin'")).rows[0];
  const hammasi = await idsFor(admin, { rollar: ['dekan'] });
  assert.ok(hammasi.includes(dekan.id) && hammasi.includes(dekanB.id), 'admin barcha fakultet dekanlariga yubora oladi');
  assert.ok(!hammasi.includes(zam.id), 'zamdekan dekan sifatida tanlanmasligi kerak');
});

test('dekanat: o\'z fakultetidagi talabalarga va hammaga; boshqa fakultetga yubora olmaydi', async () => {
  assert.deepEqual(await idsFor(dekan, { rollar: ['student'] }), sorted(sa1, sa2));
  assert.deepEqual(await idsFor(dekan, { rollar: ['student'], guruh: 'XA-02' }), sorted(sa2));
  assert.deepEqual(await idsFor(dekan, { rollar: ['hamma'] }), sorted(dekan, zam, tyutor, teacherA, sa1, sa2));   // admin va boshqa fakultet kirmaydi
  await assert.rejects(idsFor(dekan, { rollar: ['rektorat'] }), /faqat o'z fakultetidagi/);
  await assert.rejects(idsFor(dekan, { rollar: ['admin'] }), /faqat o'z fakultetidagi/);
  await assert.rejects(idsFor(dekan, { logins: sb1.login }), /huquqingiz yo'q/);
  assert.deepEqual(await idsFor(dekan, { logins: sa1.login }), sorted(sa1), 'bitta talabaga');
});

test('tyutor: faqat o\'z guruhi talabalariga; dekanga, boshqa guruhga va boshqa rollarga yubora olmaydi', async () => {
  assert.deepEqual(await idsFor(tyutor, { rollar: ['student'] }), sorted(sa1));
  await assert.rejects(idsFor(tyutor, { rollar: ['student'], guruh: 'XA-02' }), /biriktirilmagan/);
  await assert.rejects(idsFor(tyutor, { rollar: ['dekan'] }), /faqat o'z guruhlaridagi/);
  await assert.rejects(idsFor(tyutor, { rollar: ['tyutor'] }), /faqat o'z guruhlaridagi/);
  await assert.rejects(idsFor(tyutor, { logins: sa2.login }), /huquqingiz yo'q/);
  assert.deepEqual(await idsFor(tyutor, { logins: sa1.login }), sorted(sa1));
});

test('talaba va o\'qituvchi boshqalarga xabar yubora olmaydi', async () => {
  await assert.rejects(send(sa1, { rollar: ['student'] }), /administrator, dekanat va tyutor/);
  await assert.rejects(send(teacherA, { rollar: ['student'] }), /administrator, dekanat va tyutor/);
});

test('xabar yetkaziladi, oxirida yuboruvchi imzosi bor, o\'ziga nusxa ham keladi, boshqalar olmaydi', async () => {
  const spec = await svc.parseAuditoriya({ logins: sa1.login });
  spec.users.push(dekan.id);                                          // "menga ham nusxa"
  const id = await svc.create({ actor: dekan, turi: 'oddiy', sarlavha: 'Dekanatga kelib keting', matn: 'Ertaga 10:00', auditoriya: spec });
  await svc.tick();
  const n = await inbox(sa1.id, id);
  assert.equal(n.length, 1);
  assert.match(n[0].matn, /Ertaga 10:00\n— Test I\., Dekan$/);
  assert.equal((await inbox(dekan.id, id)).length, 1, 'nusxa kelmadi');
  for (const u of [sa2, sb1, zam, tyutor]) assert.equal((await inbox(u.id, id)).length, 0, `${u.login} olmasligi kerak edi`);
  const e = (await pool.query('SELECT auditoriya FROM eslatma_xabar WHERE id = $1', [id])).rows[0];
  assert.ok(e.auditoriya.users.includes(sa1.id));
});

test('veb: dekanat /xabarlar ochadi, talabaga yuboradi; /admin/xabarlar va boshqaning xabari yopiq', async () => {
  const web = await login(app, dekan.login);
  assert.equal((await web.get('/xabarlar')).status, 200);
  assert.equal((await web.get('/xabarlar/yangi')).status, 200);
  const qid = await web.get(`/xabarlar/qidiruv?q=${encodeURIComponent(sa1.login)}`);
  assert.equal(qid.status, 200);
  assert.match(qid.text, new RegExp(sa1.login));
  assert.doesNotMatch((await web.get(`/xabarlar/qidiruv?q=${encodeURIComponent(sb1.login)}`)).text, new RegExp(sb1.login), 'boshqa fakultet talabasi qidiruvda ko\'rinmasligi kerak');
  const r = await form(web, '/xabarlar', [['user_ids', String(sa1.id)], ['turi', 'oddiy'], ['sarlavha', 'Dekanatga keling'], ['yuborish', 'hozir']]);
  assert.equal(r.status, 302);
  const id = Number(r.headers.location.split('/').pop());
  assert.equal((await web.get(`/xabarlar/${id}`)).status, 200);
  // boshqa fakultet talabasiga — rad
  const bad = await form(web, '/xabarlar', [['user_ids', String(sb1.id)], ['turi', 'oddiy'], ['sarlavha', 'Begona']]);
  assert.equal(bad.status, 302);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM eslatma_xabar WHERE sarlavha = 'Begona'")).rows[0].n, 0);
  // eski admin sahifasi dekanatga yopiq
  assert.equal((await web.get('/admin/xabarlar')).status, 403);
  // boshqa dekanning xabarini ko'ra olmaydi
  const web2 = await login(app, dekanB.login);
  assert.equal((await web2.get(`/xabarlar/${id}`)).status, 404);
  assert.equal((await login(app, sa1.login).then((w) => w.get('/xabarlar'))).status, 403);
});
