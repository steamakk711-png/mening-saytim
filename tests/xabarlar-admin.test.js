// Regressiya: administrator xabar yuborishi (hammaga / bitta odamga / loginlar / rejalashtirilgan) — recipients() SQL qavs xatosi uchun
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool, createApp, resetDb, login, userId } = require('./helpers');
const svc = require('../src/modules/eslatmalarim/service');
const { today, addDays } = require('../src/lib/time');
let app, admin;
before(async () => { await resetDb(); app = createApp(); admin = await login(app, 'admin', 'admin12345'); });
after(async () => { await pool.end(); });

test('admin: hammaga (hozir)', async () => {
  const r = await admin.form('/xabarlar', { rollar: 'hamma', turi: 'oddiy', sarlavha: 'Hammaga test', matn: 'salom', yuborish: 'hozir' });
  assert.equal(r.status, 302, r.text);
  await svc.tick();
  const { rows: [e] } = await pool.query("SELECT holat, qabul_soni FROM eslatma_xabar WHERE sarlavha='Hammaga test'");
    assert.equal(e.holat, 'yuborildi');
  const { rows: [n] } = await pool.query('SELECT count(*)::int n FROM users WHERE status');
  assert.equal(e.qabul_soni, n.n);
});
test('admin: bitta odamga (user_ids) va login orqali, majburiy', async () => {
  const id = await userId('talaba1');
  let r = await admin.form('/xabarlar', { user_ids: String(id), turi: 'majburiy', sarlavha: 'Bitta odam', matn: 'x', yuborish: 'hozir' });
  assert.equal(r.status, 302, r.text);
  r = await admin.form('/xabarlar', { logins: 'talaba2, tyutor_at', turi: 'zarur', sarlavha: 'Loginlar', yuborish: 'hozir' });
  assert.equal(r.status, 302, r.text);
  await svc.tick();
  const { rows } = await pool.query("SELECT sarlavha, holat, qabul_soni FROM eslatma_xabar WHERE sarlavha IN ('Bitta odam','Loginlar') ORDER BY id");
  assert.deepEqual(rows.map(x => x.qabul_soni), [1, 2]);
  const page = await admin.get('/xabarlar'); assert.equal(page.status, 200);
  const ids = (await pool.query('SELECT id FROM eslatma_xabar ORDER BY id')).rows;
  for (const { id: i } of ids) { const d = await admin.get(`/xabarlar/${i}`); assert.equal(d.status, 200, `tafsil ${i}`); }
  assert.equal((await admin.get('/xabarlar/yangi')).status, 200);
  assert.equal((await admin.get('/xabarlar/qidiruv?q=talaba')).status, 200);
});
test('admin: rejalashtirilgan (vaqt) + talabalar filtr + dekan', async () => {
  const sana = addDays(today(), 10);
  let r = await admin.form('/xabarlar', { rollar: ['student', 'dekan'], kurs: '2', turi: 'oddiy', sarlavha: 'Rejali', yuborish: 'vaqt', sana, soat: '10:00' });
  assert.equal(r.status, 302, r.text);
  const { rows: [e] } = await pool.query("SELECT holat FROM eslatma_xabar WHERE sarlavha='Rejali'");
  assert.equal(e.holat, 'rejalangan');
});
