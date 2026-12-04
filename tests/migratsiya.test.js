// Jadval nomlari to'qnashuvi: begona `eslatmalar` jadvali bo'lgan bazada ham, eski nomlar bilan yaratilgan bazada ham ishlashi kerak
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('./helpers');
const { migrate, ensureAdmin } = require('../src/db/migrate');
const svc = require('../src/modules/eslatmalarim/service');

const quiet = { log: () => {} };
const cols = async (t) => (await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1", [t])).rows.map((r) => r.column_name);
const exists = async (t) => (await pool.query('SELECT to_regclass($1) AS r', [`public.${t}`])).rows[0].r !== null;
const fresh = async () => { await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); };
const adminOf = async () => { await ensureAdmin(pool, 'admin', 'admin12345', quiet); return (await pool.query("SELECT * FROM users WHERE login = 'admin'")).rows[0]; };
after(() => pool.end());

test('begona `eslatmalar` jadvali bor bazada: unga tegilmaydi, ilova o\'z jadvallari bilan ishlaydi', async () => {
  await fresh();
  // foydalanuvchi bazasidagi holat: boshqa tuzilishdagi eslatmalar jadvali (turi, auditoriya, urinishlar ustunlari yo'q)
  await pool.query(`CREATE TABLE eslatmalar (id BIGSERIAL PRIMARY KEY, yaratuvchi_id BIGINT, yuborish_vaqti TIMESTAMPTZ, holat TEXT, matn TEXT)`);
  await pool.query("INSERT INTO eslatmalar (yaratuvchi_id, matn) VALUES (1, 'begona yozuv')");
  await migrate(pool, quiet);
  await migrate(pool, quiet);                                            // qayta ishga tushirish xavfsiz

  assert.deepEqual((await cols('eslatmalar')).sort(), ['holat', 'id', 'matn', 'yaratuvchi_id', 'yuborish_vaqti']);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM eslatmalar')).rows[0].n, 1);
  assert.equal(await exists('eslatma_qabul'), false);                      // 005 ning noto'g'ri izi tozalangan
  assert.ok((await cols('eslatma_xabar')).includes('auditoriya'));
  assert.ok((await cols('eslatma_xabar_qabul')).includes('keyingi_takror'));
  const fk = await pool.query(`SELECT confrelid::regclass::text AS t FROM pg_constraint WHERE conrelid = 'bildirishnomalar'::regclass AND contype = 'f' AND confrelid::regclass::text LIKE 'eslatma%'`);
  assert.deepEqual(fk.rows.map((r) => r.t), ['eslatma_xabar']);

  // ilova haqiqatan ishlaydi: kalendar so'rovi, xabar yuborish, majburiy banner so'rovi
  const admin = await adminOf();
  const id = await svc.create({ actor: admin, turi: 'majburiy', sarlavha: 'Sinov', auditoriya: await svc.parseAuditoriya({ logins: 'admin' }) });
  const r = await svc.tick();
  assert.equal(r.yuborildi, 1);
  assert.equal((await svc.majburiyOchiq(admin.id)).length, 1);
  assert.equal((await svc.oyKalendar(admin.id, null)).kunlar.length > 27, true);
  assert.equal((await svc.qabulQilingan(admin.id)).length, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM bildirishnomalar WHERE eslatma_id = $1', [id])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM eslatmalar')).rows[0].n, 1, 'begona jadvalga yozilmagan bo\'lishi kerak');
});

test('eski nomlar (eslatmalar/eslatma_qabul) bilan yaratilgan bazada ma\'lumot saqlanib nomi almashadi', async () => {
  await fresh();
  await migrate(pool, quiet);
  const admin = await adminOf();
  const id = await svc.create({ actor: admin, turi: 'zarur', sarlavha: 'Eski nomdagi xabar', auditoriya: await svc.parseAuditoriya({ logins: 'admin' }) });
  await svc.tick();
  // 005 dan keyingi (eski) holatni qayta tiklaymiz
  await pool.query('ALTER TABLE eslatma_xabar RENAME TO eslatmalar');
  await pool.query('ALTER TABLE eslatma_xabar_qabul RENAME TO eslatma_qabul');
  await pool.query("DELETE FROM schema_migrations WHERE version = '006_eslatma_nomlari'");
  await migrate(pool, quiet);
  assert.equal(await exists('eslatmalar'), false);
  assert.equal(await exists('eslatma_qabul'), false);
  const e = (await pool.query('SELECT sarlavha, holat FROM eslatma_xabar WHERE id = $1', [id])).rows[0];
  assert.deepEqual(e, { sarlavha: 'Eski nomdagi xabar', holat: 'yuborildi' });
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM eslatma_xabar_qabul WHERE eslatma_id = $1', [id])).rows[0].n, 1);
  assert.equal((await svc.majburiyOchiq(admin.id)).length, 0);
  assert.equal((await svc.qabulQilingan(admin.id)).length, 1);
});
