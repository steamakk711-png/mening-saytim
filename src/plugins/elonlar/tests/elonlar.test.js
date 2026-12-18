// elonlar.test.js — elonlar plagini integratsion testlari
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pool, createApp, resetDb, login, userId } = require('../../../../tests/helpers');

let app;

before(async () => {
  await resetDb();

  // Migratsiya va marshrutlar umumiy plugin loader orqali avtomatik ulanadi.
  app = createApp();
});

after(() => pool.end());

test('elonlar: jadvallar yaratilgan bo\'lishi kerak', async () => {
  const { rows } = await pool.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name LIKE 'elonlar_%'`,
  );
  const tables = rows.map((r) => r.table_name);
  assert.ok(tables.includes('elonlar_xabarlar'), 'elonlar_xabarlar mavjud');
  assert.ok(tables.includes('elonlar_imtihonlar'), 'elonlar_imtihonlar mavjud');
  assert.ok(tables.includes('elonlar_oqilganlar'), 'elonlar_oqilganlar mavjud');
});

test('elonlar: talaba e\'lonlar va imtihonlarni ko\'ra oladi', async () => {
  const agent = await login(app, 'talaba1');
  const res1 = await agent.get('/elonlar');
  assert.equal(res1.status, 200);
  assert.match(res1.text, /E'lonlar va xabarnomalar/);

  const res2 = await agent.get('/elonlar/imtihonlar');
  assert.equal(res2.status, 200);
  assert.match(res2.text, /Imtihon sanalari jadvali/);
});

test('elonlar: talaba admin boshqaruviga kira olmaydi (403)', async () => {
  const agent = await login(app, 'talaba1');
  const res = await agent.get('/admin/elonlar');
  assert.equal(res.status, 403);

  const resNew = await agent.get('/admin/elonlar/yangi');
  assert.equal(resNew.status, 403);
});

test('elonlar: admin universitet yangiligi yarata oladi', async () => {
  const agent = await login(app, 'admin', 'admin12345');

  const createRes = await agent.form('/admin/elonlar', {
    sarlavha: 'Yangi o\'quv yili boshlanishi haqida',
    qisqa_mazmun: 'Barcha talabalar diqqatiga',
    toliq_matn: 'Yangi o\'quv yili 4-sentabrdan an\'anaviy shaklda boshlanadi.',
    kategoriya: 'yangilik',
    daraja: 'oddiy',
    is_pinned: 'on',
  });

  assert.equal(createRes.status, 302, 'E\'lon yaratilgach redirect bo\'ladi');
  const newUrl = createRes.headers.location;

  const showRes = await agent.get(newUrl);
  assert.equal(showRes.status, 200);
  // Handlebars safely HTML-escapes apostrophes in rendered text.
  assert.match(showRes.text, /Yangi o&#x27;quv yili boshlanishi haqida/);
  assert.match(showRes.text, /Qadalgan/);
});

test('elonlar: dekanat imtihon sanasi bilan e\'lon yarata oladi va .ics yuklay oladi', async () => {
  const agent = await login(app, 'dekan_at');

  const createRes = await agent.form('/admin/elonlar', {
    sarlavha: 'Dasturlash fanidan yakuniy nazorat',
    qisqa_mazmun: 'AT fakulteti talabalari uchun',
    toliq_matn: 'Yakuniy nazorat kompyuter xonalarida test shaklida o\'tkaziladi.',
    kategoriya: 'imtihon',
    daraja: 'muhim',
    fan_nomi: 'Web dasturlash asoslari',
    nazorat_turi: 'yakuniy',
    imtihon_sanasi: '2026-11-20',
    boshlanish_vaqti: '09:00',
    tugash_vaqti: '11:00',
    bino_xona: '2-bino, 405-xona',
  });

  assert.equal(createRes.status, 302);
  const showUrl = createRes.headers.location;
  const showRes = await agent.get(showUrl);
  assert.equal(showRes.status, 200);
  assert.match(showRes.text, /Web dasturlash asoslari/);
  assert.match(showRes.text, /2-bino, 405-xona/);

  // .ics kalendar yuklab olish
  const elonId = showUrl.split('/').pop();
  const icsRes = await agent.get(`/elonlar/${elonId}/kalendar.ics`);
  assert.equal(icsRes.status, 200);
  assert.match(icsRes.text, /BEGIN:VCALENDAR/);
  assert.match(icsRes.text, /Web dasturlash asoslari/);
});

test('elonlar: dekanat universitet yangiligi yarata olmaydi (403)', async () => {
  const agent = await login(app, 'dekan_at');
  const res = await agent.form('/admin/elonlar', {
    sarlavha: 'Rektorat farmoyishi',
    toliq_matn: 'Universitet miqyosida yangilik...',
    kategoriya: 'yangilik',
  });
  assert.equal(res.status, 403);
});

test('elonlar: talaba e\'lonni ochganda yoki tugmani bosganda o\'qilgan deb belgilanadi', async () => {
  const { rows: [elon] } = await pool.query('SELECT id FROM elonlar_xabarlar LIMIT 1');
  const tAgent = await login(app, 'talaba1');

  // E'lon sahifasini ochish
  const openRes = await tAgent.get(`/elonlar/${elon.id}`);
  assert.equal(openRes.status, 200);

  const tId = await userId('talaba1');
  const { rows: oqilgan } = await pool.query(
    'SELECT * FROM elonlar_oqilganlar WHERE user_id = $1 AND elon_id = $2',
    [tId, elon.id],
  );
  assert.equal(oqilgan.length, 1, 'Avtomatik o\'qilgan deb qayd etilgan');

  // htmx orqali ham qayta bosilganda xato bermasligi
  const btnRes = await tAgent.post(`/elonlar/${elon.id}/oqildi`)
    .set('HX-Request', 'true')
    .set('X-CSRF-Token', tAgent.csrf);
  assert.equal(btnRes.status, 200);
  assert.match(btnRes.text, /O'qildi/);
});

test('elonlar: dekanat o\'qiganlar tahlilini ko\'ra oladi', async () => {
  const { rows: [elon] } = await pool.query('SELECT id FROM elonlar_xabarlar LIMIT 1');
  const dAgent = await login(app, 'dekan_at');

  const res = await dAgent.get(`/admin/elonlar/${elon.id}/oqiganlar`);
  assert.equal(res.status, 200);
  assert.match(res.text, /Tanishish tahlili/);
  assert.match(res.text, /Qamrov darajasi/);
});

test('elonlar: validatsiya xatosi (qisqa sarlavha)', async () => {
  const agent = await login(app, 'admin', 'admin12345');
  const res = await agent.form('/admin/elonlar', {
    sarlavha: 'a', // 3 belgidan kam
    toliq_matn: 'matn',
    kategoriya: 'yangilik',
  });
  assert.equal(res.status, 400);
  assert.match(res.text, /Sarlavha kamida 3 belgi/);
});
