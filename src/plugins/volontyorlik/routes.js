const express = require('express');
const { z } = require('zod');
const db = require('../../db/pool');
const { ah, flash, idParam, notFound, forbidden, AppError } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const { userScope } = require('../../lib/scope');
const { audit } = require('../../lib/audit');
const { today, nowTime, isYmd } = require('../../lib/time');
const opts = require('../../lib/options');

const router = express.Router();
const MANAGERS = ['admin', 'dekanat'];
const TYPES = ['konferensiya', 'sport', 'madaniy', 'ijtimoiy', 'boshqa'];
const createSchema = z.object({
  nomi: z.string().trim().min(3, 'Tadbir nomi kamida 3 belgidan iborat').max(180),
  tavsif: z.string().trim().max(5000).default(''),
  turi: z.enum(TYPES),
  sana: z.string().refine(isYmd, 'Sanani to‘g‘ri kiriting'),
  boshlanish: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Boshlanish vaqtini kiriting'),
  tugash: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Tugash vaqtini kiriting'),
  manzil: z.string().trim().min(2).max(240),
  limit_soni: z.coerce.number().int().min(1).max(10000),
  bron_muddati: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Bron muddatini kiriting'),
  fakultet_id: z.union([z.literal(''), z.coerce.number().int().positive()]).optional().default(''),
  status: z.enum(['draft', 'published']),
});

function localStamp(value) {
  return `${value.replace('T', ' ')}:00+05:00`;
}
function activeCountSql() {
  return `(SELECT count(*)::int FROM volontyorlik_bronlar vb WHERE vb.tadbir_id = t.id AND vb.status = 'active')`;
}
async function managedEvent(id, actor, req, client = db) {
  const { rows: [event] } = await client.query('SELECT * FROM volontyorlik_tadbirlar WHERE id = $1', [id]);
  if (!event) throw notFound('Tadbir topilmadi');
  if (actor.role === 'admin') return event;
  if (actor.role !== 'dekanat') throw forbidden();
  const scope = await userScope(actor, req);
  if (!scope.fakultetId || Number(event.fakultet_id) !== Number(scope.fakultetId)) throw forbidden();
  return event;
}
async function getEventFormData(actor, req) {
  return { fakultetlar: await opts.fakultetlar(actor, req), turlar: TYPES };
}

// Talaba: ochiq tadbirlar
router.get('/volontyorlik', ah(async (req, res) => {
  if (!['student', ...MANAGERS].includes(req.user.role)) throw forbidden();
  const student = req.user.role === 'student';
  const params = [today(), nowTime()];
  let audience = "t.status = 'published' AND (t.sana > $1::date OR (t.sana = $1::date AND t.tugash > $2::time))";
  if (student) {
    const { rows: [studentGroup] } = await db.query(
      'SELECT g.fakultet_id FROM student_info s JOIN guruhlar g ON g.nomi = s.guruh WHERE s.user_id = $1', [req.user.id]);
    params.push(studentGroup?.fakultet_id || -1);
    audience += ` AND (t.fakultet_id IS NULL OR t.fakultet_id = $${params.length})`;
  } else if (req.user.role === 'dekanat') {
    const scope = await userScope(req.user, req);
    params.push(scope.fakultetId || -1);
    audience += ` AND (t.fakultet_id IS NULL OR t.fakultet_id = $${params.length})`;
  }
  const { rows } = await db.query(
    `SELECT t.*, b.nomi AS fakultet_nomi, ${activeCountSql()} AS bronlar_soni,
       CASE WHEN t.fakultet_id IS NULL THEN 'Barcha fakultetlar' ELSE b.nomi END AS auditoriya
     FROM volontyorlik_tadbirlar t LEFT JOIN bolimlar b ON b.id = t.fakultet_id
     WHERE ${audience} ORDER BY t.sana, t.boshlanish`, params);
  const mine = student ? (await db.query("SELECT tadbir_id FROM volontyorlik_bronlar WHERE student_id = $1 AND status = 'active'", [req.user.id])).rows : [];
  const mineSet = new Set(mine.map((r) => r.tadbir_id));
  for (const e of rows) {
    e.bron_qilganman = mineSet.has(e.id);
    e.bosh_joy = Math.max(0, e.limit_soni - e.bronlar_soni);
  }
  res.render('volontyorlik/list', { title: 'Volontyorlik tadbirlari', tadbirlar: rows, isStudent: student });
}));

router.get('/volontyorlik/:id(\\d+)', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const { rows: [event] } = await db.query(
    `SELECT t.*, b.nomi AS fakultet_nomi, ${activeCountSql()} AS bronlar_soni
       FROM volontyorlik_tadbirlar t LEFT JOIN bolimlar b ON b.id = t.fakultet_id WHERE t.id = $1`, [id]);
  if (!event) throw notFound('Tadbir topilmadi');
  if (req.user.role === 'student') {
    if (event.status !== 'published') throw notFound('Tadbir topilmadi');
    if (event.fakultet_id) {
      const { rows: [g] } = await db.query('SELECT g.fakultet_id FROM student_info s JOIN guruhlar g ON g.nomi = s.guruh WHERE s.user_id = $1', [req.user.id]);
      if (!g || Number(g.fakultet_id) !== Number(event.fakultet_id)) throw notFound('Tadbir topilmadi');
    }
    const { rows: [booking] } = await db.query("SELECT id FROM volontyorlik_bronlar WHERE tadbir_id = $1 AND student_id = $2 AND status = 'active'", [id, req.user.id]);
    event.bron_qilganman = Boolean(booking);
  } else if (MANAGERS.includes(req.user.role)) {
    await managedEvent(id, req.user, req);
  } else throw forbidden();
  event.bosh_joy = Math.max(0, event.limit_soni - event.bronlar_soni);
  res.render('volontyorlik/detail', { title: event.nomi, tadbir: event, isStudent: req.user.role === 'student' });
}));

// Talaba bron qiladi: tadbir qatori FOR UPDATE bilan qulflanadi, limit atomar tekshiriladi.
router.post('/volontyorlik/:id/bron', requireRole('student'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  await db.tx(async (client) => {
    const { rows: [event] } = await client.query('SELECT * FROM volontyorlik_tadbirlar WHERE id = $1 FOR UPDATE', [id]);
    if (!event || event.status !== 'published') throw new AppError('Bu tadbirga bron qilish mumkin emas');
    if (event.sana < today() || (event.sana === today() && event.tugash <= nowTime())) throw new AppError('Tadbir vaqti o‘tgan');
    if (new Date(event.bron_muddati).getTime() <= Date.now()) throw new AppError('Bron muddati tugagan');
    if (event.fakultet_id) {
      const { rows: [g] } = await client.query('SELECT g.fakultet_id FROM student_info s JOIN guruhlar g ON g.nomi = s.guruh WHERE s.user_id = $1', [req.user.id]);
      if (!g || Number(g.fakultet_id) !== Number(event.fakultet_id)) throw forbidden('Bu tadbir sizning fakultetingiz uchun emas');
    }
    const { rows: [existing] } = await client.query("SELECT id FROM volontyorlik_bronlar WHERE tadbir_id = $1 AND student_id = $2 AND status = 'active'", [id, req.user.id]);
    if (existing) throw new AppError('Siz ushbu tadbirga avval bron qilgansiz');
    const { rows: [count] } = await client.query("SELECT count(*)::int AS n FROM volontyorlik_bronlar WHERE tadbir_id = $1 AND status = 'active'", [id]);
    if (count.n >= event.limit_soni) throw new AppError('Afsuski, barcha volontyorlik joylari band qilingan');
    const { rows: [booking] } = await client.query("INSERT INTO volontyorlik_bronlar (tadbir_id, student_id) VALUES ($1, $2) RETURNING id", [id, req.user.id]);
    await audit({ client, req, amal: 'volontyorlik.bron', obyekt: 'volontyorlik_bronlar', obyektId: booking.id, yangi: { tadbir_id: id, student_id: req.user.id } });
  });
  flash(req, 'ok', 'Volontyorlik tadbiriga muvaffaqiyatli bron qilindingiz');
  res.redirect(`/volontyorlik/${id}`);
}));

router.get('/volontyorlik/bronlarim', requireRole('student'), ah(async (req, res) => {
  const { rows } = await db.query(
    `SELECT vb.*, t.nomi, t.sana, t.boshlanish, t.tugash, t.manzil, t.status AS tadbir_status
       FROM volontyorlik_bronlar vb JOIN volontyorlik_tadbirlar t ON t.id = vb.tadbir_id
      WHERE vb.student_id = $1 ORDER BY vb.bron_vaqti DESC`, [req.user.id]);
  res.render('volontyorlik/my-bookings', { title: 'Mening bronlarim', bronlar: rows });
}));

router.post('/volontyorlik/bron/:id/bekor', requireRole('student'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  await db.tx(async (client) => {
    const { rows: [booking] } = await client.query(
      `SELECT vb.*, t.bron_muddati FROM volontyorlik_bronlar vb JOIN volontyorlik_tadbirlar t ON t.id = vb.tadbir_id
        WHERE vb.id = $1 AND vb.student_id = $2 FOR UPDATE OF vb`, [id, req.user.id]);
    if (!booking || booking.status !== 'active') throw notFound('Faol bron topilmadi');
    if (new Date(booking.bron_muddati).getTime() <= Date.now()) throw new AppError('Bron muddati tugaganligi sababli bekor qilib bo‘lmaydi');
    await client.query("UPDATE volontyorlik_bronlar SET status = 'cancelled', bekor_qilingan_vaqt = now() WHERE id = $1", [id]);
    await audit({ client, req, amal: 'volontyorlik.bron_cancel', obyekt: 'volontyorlik_bronlar', obyektId: id, eski: booking, yangi: { status: 'cancelled' } });
  });
  flash(req, 'ok', 'Bron bekor qilindi');
  res.redirect('/volontyorlik/bronlarim');
}));

// Boshqaruv paneli
router.use('/admin/volontyorlik', requireRole(...MANAGERS));
router.get('/admin/volontyorlik', ah(async (req, res) => {
  const params = [];
  let where = '';
  if (req.user.role === 'dekanat') {
    const scope = await userScope(req.user, req);
    params.push(scope.fakultetId || -1);
    where = `WHERE t.fakultet_id = $1`;
  }
  const { rows } = await db.query(
    `SELECT t.*, b.nomi AS fakultet_nomi, ${activeCountSql()} AS bronlar_soni
       FROM volontyorlik_tadbirlar t LEFT JOIN bolimlar b ON b.id = t.fakultet_id ${where}
      ORDER BY t.created_at DESC`, params);
  for (const e of rows) e.bosh_joy = Math.max(0, e.limit_soni - e.bronlar_soni);
  res.render('volontyorlik/admin-list', { title: 'Volontyorlik boshqaruvi', tadbirlar: rows });
}));

router.get('/admin/volontyorlik/yangi', ah(async (req, res) => {
  res.render('volontyorlik/form', { title: 'Yangi tadbir', ...await getEventFormData(req.user, req), tadbir: { status: 'published', turi: 'boshqa', sana: today(), boshlanish: '09:00', tugash: '10:00', limit_soni: 10 } });
}));

router.get('/admin/volontyorlik/:id/tahrirlash', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const tadbir = await managedEvent(id, req.user, req);
  const { rows: [count] } = await db.query("SELECT count(*)::int AS n FROM volontyorlik_bronlar WHERE tadbir_id = $1 AND status = 'active'", [id]);
  if (count.n > tadbir.limit_soni) throw new AppError('Limit faol bronlar sonidan kam bo‘lishi mumkin emas');
  res.render('volontyorlik/form', { title: 'Tadbirni tahrirlash', ...await getEventFormData(req.user, req), tadbir: { ...tadbir, bron_muddati: new Date(tadbir.bron_muddati).toLocaleString('sv-SE', { timeZone: 'Asia/Tashkent' }).replace(' ', 'T').slice(0, 16), faol_bronlar: count.n }, edit: true });
}));

router.post('/admin/volontyorlik/:id', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const old = await managedEvent(id, req.user, req);
  if (['cancelled', 'completed'].includes(old.status)) throw new AppError('Yakunlangan yoki bekor qilingan tadbirni tahrirlab bo‘lmaydi');
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    flash(req, 'err', parsed.error.issues.map((i) => i.message).join('. '));
    return res.redirect(`/admin/volontyorlik/${id}/tahrirlash`);
  }
  const d = parsed.data;
  if (d.tugash <= d.boshlanish || d.sana < today()) throw new AppError('Tadbir sanasi yoki vaqti noto‘g‘ri');
  if (new Date(localStamp(d.bron_muddati)).getTime() <= Date.now()) throw new AppError('Bron muddati kelajakdagi vaqt bo‘lishi kerak');
  const { rows: [count] } = await db.query("SELECT count(*)::int AS n FROM volontyorlik_bronlar WHERE tadbir_id = $1 AND status = 'active'", [id]);
  if (d.limit_soni < count.n) throw new AppError(`Limit faol bronlar sonidan kam bo‘lishi mumkin emas (${count.n})`);
  let facultyId = d.fakultet_id === '' ? null : Number(d.fakultet_id);
  if (req.user.role === 'dekanat') facultyId = (await userScope(req.user, req)).fakultetId;
  if (facultyId) {
    const { rows: [faculty] } = await db.query("SELECT id FROM bolimlar WHERE id = $1 AND turi = 'fakultet'", [facultyId]);
    if (!faculty) throw new AppError('Fakultet topilmadi');
  }
  await db.query(`UPDATE volontyorlik_tadbirlar SET nomi=$1,tavsif=$2,turi=$3,sana=$4,boshlanish=$5,tugash=$6,manzil=$7,limit_soni=$8,bron_muddati=$9,fakultet_id=$10,status=$11,updated_at=now() WHERE id=$12`,
    [d.nomi,d.tavsif,d.turi,d.sana,d.boshlanish,d.tugash,d.manzil,d.limit_soni,localStamp(d.bron_muddati),facultyId,d.status,id]);
  await audit({ req, amal: 'volontyorlik.update', obyekt: 'volontyorlik_tadbirlar', obyektId: id, eski: old, yangi: { ...d, fakultet_id: facultyId } });
  flash(req, 'ok', 'Tadbir ma’lumotlari yangilandi');
  res.redirect('/admin/volontyorlik');
}));

router.post('/admin/volontyorlik', ah(async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    flash(req, 'err', parsed.error.issues.map((i) => i.message).join('. '));
    return res.redirect('/admin/volontyorlik/yangi');
  }
  const d = parsed.data;
  if (d.tugash <= d.boshlanish) throw new AppError('Tugash vaqti boshlanish vaqtidan keyin bo‘lishi kerak');
  if (d.sana < today()) throw new AppError('Tadbir sanasi bugundan oldin bo‘lishi mumkin emas');
  if (new Date(localStamp(d.bron_muddati)).getTime() <= Date.now()) throw new AppError('Bron muddati kelajakdagi vaqt bo‘lishi kerak');
  let facultyId = d.fakultet_id === '' ? null : Number(d.fakultet_id);
  if (req.user.role === 'dekanat') {
    const scope = await userScope(req.user, req);
    if (!scope.fakultetId) throw forbidden('Fakultet doirasi aniqlanmadi');
    if (facultyId && facultyId !== scope.fakultetId) throw forbidden();
    facultyId = scope.fakultetId;
  }
  if (facultyId) {
    const { rows: [faculty] } = await db.query("SELECT id FROM bolimlar WHERE id = $1 AND turi = 'fakultet'", [facultyId]);
    if (!faculty) throw new AppError('Fakultet topilmadi');
  }
  const { rows: [event] } = await db.query(
    `INSERT INTO volontyorlik_tadbirlar (nomi,tavsif,turi,sana,boshlanish,tugash,manzil,limit_soni,bron_muddati,fakultet_id,yaratuvchi_id,status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [d.nomi,d.tavsif,d.turi,d.sana,d.boshlanish,d.tugash,d.manzil,d.limit_soni,localStamp(d.bron_muddati),facultyId,req.user.id,d.status]);
  await audit({ req, amal: 'volontyorlik.create', obyekt: 'volontyorlik_tadbirlar', obyektId: event.id, yangi: { ...d, fakultet_id: facultyId } });
  flash(req, 'ok', 'Volontyorlik tadbiri yaratildi');
  res.redirect('/admin/volontyorlik');
}));

router.get('/admin/volontyorlik/:id', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const event = await managedEvent(id, req.user, req);
  const { rows: [count] } = await db.query("SELECT count(*)::int AS n FROM volontyorlik_bronlar WHERE tadbir_id = $1 AND status = 'active'", [id]);
  res.render('volontyorlik/detail', { title: event.nomi, tadbir: { ...event, bronlar_soni: count.n, bosh_joy: Math.max(0, event.limit_soni - count.n) }, isStudent: false });
}));

router.post('/admin/volontyorlik/:id/status', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const event = await managedEvent(id, req.user, req);
  const status = String(req.body.status || '');
  if (!['published', 'closed', 'cancelled', 'completed'].includes(status)) throw new AppError('Noto‘g‘ri tadbir holati');
  if (event.status === 'cancelled' || event.status === 'completed') throw new AppError('Yakunlangan yoki bekor qilingan tadbir holatini o‘zgartirib bo‘lmaydi');
  if (status === 'published' && event.sana < today()) throw new AppError('O‘tgan sanali tadbirni e’lon qilib bo‘lmaydi');
  await db.tx(async (client) => {
    await client.query('UPDATE volontyorlik_tadbirlar SET status = $1, updated_at = now() WHERE id = $2', [status, id]);
    if (status === 'cancelled') {
      await client.query("UPDATE volontyorlik_bronlar SET status = 'cancelled', bekor_qilingan_vaqt = now() WHERE tadbir_id = $1 AND status = 'active'", [id]);
    }
    await audit({ client, req, amal: 'volontyorlik.status', obyekt: 'volontyorlik_tadbirlar', obyektId: id, eski: { status: event.status }, yangi: { status } });
  });
  flash(req, 'ok', 'Tadbir holati yangilandi');
  res.redirect('/admin/volontyorlik');
}));

router.get('/admin/volontyorlik/:id/bronlar', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const event = await managedEvent(id, req.user, req);
  const { rows } = await db.query(
    `SELECT vb.id, vb.status, vb.bron_vaqti, vb.bekor_qilingan_vaqt,
            u.ism, u.familiya, u.ochestva, u.login, s.guruh, s.kurs
       FROM volontyorlik_bronlar vb JOIN users u ON u.id = vb.student_id
       LEFT JOIN student_info s ON s.user_id = u.id
      WHERE vb.tadbir_id = $1 ORDER BY vb.bron_vaqti`, [id]);
  res.render('volontyorlik/bookings', { title: 'Volontyorlar ro‘yxati', tadbir: event, bronlar: rows });
}));

router.get('/admin/volontyorlik/:id/export', ah(async (req, res) => {
  const id = idParam(req.params.id);
  await managedEvent(id, req.user, req);
  const { rows } = await db.query(
    `SELECT u.familiya, u.ism, u.ochestva, u.login, s.guruh, s.kurs, vb.status, vb.bron_vaqti
       FROM volontyorlik_bronlar vb JOIN users u ON u.id = vb.student_id LEFT JOIN student_info s ON s.user_id = u.id
      WHERE vb.tadbir_id = $1 ORDER BY u.familiya, u.ism`, [id]);
  const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Familiya','Ism','Otasining ismi','Login','Guruh','Kurs','Holat','Bron vaqti'], ...rows.map((r) => [r.familiya,r.ism,r.ochestva,r.login,r.guruh,r.kurs,r.status,r.bron_vaqti])];
  const csv = '\uFEFF' + lines.map((line) => line.map(csvCell).join(';')).join('\r\n');
  await audit({ req, amal: 'volontyorlik.export', obyekt: 'volontyorlik_tadbirlar', obyektId: id, yangi: { qatorlar: rows.length } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="volontyorlar-${id}.csv"`);
  res.send(csv);
}));

module.exports = router;
