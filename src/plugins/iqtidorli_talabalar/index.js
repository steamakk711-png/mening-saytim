const express = require('express');
const path = require('node:path');
const { ah, flash, idParam, AppError, forbidden, notFound, zodErrors } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const { audit } = require('../../lib/audit');
const { today } = require('../../lib/time');
const { TYPES, LEVELS, achievementSchema, reviewSchema } = require('./validators');
const service = require('./service');
const eventService = require('./events-service');
const { eventSchema } = require('./event-validators');

const router = express.Router();
const VIEWS = path.join(__dirname, 'views', 'iqtidorli_talabalar');
const STUDENTS = ['student'];
const STAFF = ['admin', 'dekanat', 'teacher', 'tyutor', 'xodim'];
const MANAGERS = ['admin', 'dekanat'];
const typeLabels = { tadbir: 'Tadbir', olimpiada: 'Olimpiada', sport: 'Sport', ilmiy: 'Ilmiy faoliyat', ijodiy: 'Ijodiy faoliyat', boshqa: 'Boshqa' };
const levelLabels = { universitet: 'Universitet', tuman: 'Tuman', viloyat: 'Viloyat', respublika: 'Respublika', xalqaro: 'Xalqaro' };
const statusLabels = { kutilmoqda: 'Ko‘rib chiqilmoqda', tasdiqlandi: 'Tasdiqlandi', rad_etildi: 'Rad etildi' };
const view = (name) => path.join(VIEWS, name);

function formData(body) {
  return {
    turi: body.turi, nomi: body.nomi, tavsif: body.tavsif, daraja: body.daraja,
    tashkilot: body.tashkilot, sana: body.sana, natija: body.natija, dalil_url: body.dalil_url,
  };
}

router.get('/iqtidorli_talabalar', ah(async (req, res) => {
  if (req.user.role === 'student') {
    const rows = await service.listForUser(req.user.id);
    return res.render(view('mine'), { title: 'Iqtidorli talabalar', rows, typeLabels, statusLabels });
  }
  if (!STAFF.includes(req.user.role)) throw forbidden();
  const filters = { status: req.query.status || '', turi: req.query.turi || '', q: String(req.query.q || '').trim().slice(0, 100) };
  const [rows, stats] = await Promise.all([
    service.listForManager({ actor: req.user, req, ...filters }), service.stats(req.user, req),
  ]);
  res.render(view('list'), { title: 'Iqtidorli talabalar', rows, stats, filters, typeLabels, statusLabels, canReview: MANAGERS.includes(req.user.role) });
}));

router.get('/iqtidorli_talabalar/yangi', requireRole(...STUDENTS), (req, res) => {
  res.render(view('form'), { title: 'Yutuq qo‘shish', item: { sana: today(), turi: 'tadbir', daraja: 'universitet' }, types: TYPES.map((v) => ({ value: v, label: typeLabels[v] })), levels: LEVELS.map((v) => ({ value: v, label: levelLabels[v] })), errors: {} });
});

router.post('/iqtidorli_talabalar', requireRole(...STUDENTS), ah(async (req, res) => {
  const parsed = achievementSchema.safeParse(formData(req.body));
  if (!parsed.success) {
    return res.status(400).render(view('form'), { title: 'Yutuq qo‘shish', item: formData(req.body), types: TYPES.map((v) => ({ value: v, label: typeLabels[v] })), levels: LEVELS.map((v) => ({ value: v, label: levelLabels[v] })), errors: zodErrors(parsed.error) });
  }
  const row = await service.create(req.user.id, parsed.data);
  await audit({ req, amal: 'iqtidorli_talabalar.create', obyekt: 'iqtidorli_talabalar_yutuqlar', obyektId: row.id, yangi: row });
  flash(req, 'ok', 'Yutug‘ingiz yuborildi. Dekanat ko‘rib chiqadi.');
  res.redirect('/iqtidorli_talabalar');
}));


// Tadbirlar va ixtiyoriy takliflar: ushbu marshrutlar :id marshrutidan oldin turishi shart.
router.get('/iqtidorli_talabalar/takliflar', requireRole(...STUDENTS), ah(async (req, res) => {
  const invitations = (await eventService.myInvitations(req.user.id)).map((item) => ({
    ...item, turi_label: typeLabels[item.turi] || item.turi,
  }));
  res.render(view('invitations'), { title: 'Menga kelgan takliflar', invitations });
}));

router.post('/iqtidorli_talabalar/takliflar/:id/javob', requireRole(...STUDENTS), ah(async (req, res) => {
  const id = idParam(req.params.id);
  if (!['qabul_qildi', 'rad etdi'].includes(req.body.javob)) throw new AppError('Taklif javobi noto‘g‘ri.');
  const updated = await eventService.respond(id, req.user.id, req.body.javob);
  if (!updated) throw new AppError('Taklif topilmadi yoki tadbir javob berish uchun yopilgan.', 409);
  await audit({ req, amal: 'iqtidorli_talabalar.invitation_response', obyekt: 'iqtidorli_talabalar_takliflar', obyektId: id, yangi: updated });
  flash(req, 'ok', req.body.javob === 'qabul_qildi' ? 'Taklif qabul qilindi. Tadbir vaqti va manzilini ko‘rishingiz mumkin.' : 'Taklif rad etildi.');
  res.redirect('/iqtidorli_talabalar/takliflar');
}));

router.get('/iqtidorli_talabalar/tadbirlar', requireRole(...MANAGERS), ah(async (req, res) => {
  const events = (await eventService.listEvents(req.user)).map((event) => ({
    ...event, turi_label: typeLabels[event.turi] || event.turi,
  }));
  res.render(view('events'), { title: 'Tadbirlar va takliflar', events });
}));

router.get('/iqtidorli_talabalar/tadbirlar/yangi', requireRole(...MANAGERS), ah(async (req, res) => {
  const faculties = await eventService.faculties();
  res.render(view('event-form'), { title: 'Tadbir yaratish', faculties, types: [
    { value: 'olimpiada', label: 'Olimpiada' }, { value: 'tanlov', label: 'Tanlov' },
    { value: 'sport', label: 'Sport' }, { value: 'ilmiy', label: 'Ilmiy' },
    { value: 'ijodiy', label: 'Ijodiy' }, { value: 'seminar', label: 'Seminar' },
    { value: 'boshqa', label: 'Boshqa' },
  ], item: { turi: 'olimpiada', sana: today(), boshlanish_vaqti: '09:00' } });
}));

router.post('/iqtidorli_talabalar/tadbirlar', requireRole(...MANAGERS), ah(async (req, res) => {
  const body = { ...req.body, fakultet_ids: Array.isArray(req.body.fakultet_ids) ? req.body.fakultet_ids : (req.body.fakultet_ids ? [req.body.fakultet_ids] : []) };
  const parsed = eventSchema.safeParse(body);
  const faculties = await eventService.faculties();
  const types = [
    { value: 'olimpiada', label: 'Olimpiada' }, { value: 'tanlov', label: 'Tanlov' },
    { value: 'sport', label: 'Sport' }, { value: 'ilmiy', label: 'Ilmiy' },
    { value: 'ijodiy', label: 'Ijodiy' }, { value: 'seminar', label: 'Seminar' },
    { value: 'boshqa', label: 'Boshqa' },
  ];
  if (!parsed.success) return res.status(400).render(view('event-form'), { title: 'Tadbir yaratish', faculties, types, item: body, error: parsed.error.issues[0]?.message || 'Ma’lumotlarni tekshiring.' });
  if (parsed.data.sana < today()) return res.status(400).render(view('event-form'), { title: 'Tadbir yaratish', faculties, types, item: body, error: 'Tadbir sanasi bugungi kundan oldin bo‘lishi mumkin emas.' });
  const event = await eventService.createEvent(req.user.id, parsed.data);
  await audit({ req, amal: 'iqtidorli_talabalar.event_create', obyekt: 'iqtidorli_talabalar_tadbirlar', obyektId: event.id, yangi: event });
  flash(req, 'ok', 'Tadbir yaratildi va mos talabalarga takliflar yuborildi.');
  res.redirect(`/iqtidorli_talabalar/tadbirlar/${event.id}`);
}));

router.get('/iqtidorli_talabalar/tadbirlar/:id', requireRole(...MANAGERS), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const event = await eventService.eventDetails(id, req.user);
  if (!event) throw notFound('Tadbir topilmadi');
  const invitations = await eventService.invitationList(id);
  res.render(view('event-show'), { title: event.nomi, event, invitations });
}));

router.get('/iqtidorli_talabalar/:id', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const item = await service.getById(id);
  if (!item) throw notFound('Yutuq topilmadi');
  const allowed = await service.canSeeStudent(req.user, item.student_id, req);
  if (!allowed) throw forbidden();
  res.render(view('show'), { title: 'Yutuq tafsilotlari', item, typeLabel: typeLabels[item.turi], statusLabel: statusLabels[item.status], canReview: MANAGERS.includes(req.user.role) && item.status === 'kutilmoqda', isOwner: req.user.role === 'student' && Number(item.student_id) === Number(req.user.id) });
}));

router.get('/iqtidorli_talabalar/:id/tahrirlash', requireRole(...STUDENTS), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const item = await service.getById(id);
  if (!item || Number(item.student_id) !== Number(req.user.id)) throw notFound('Yutuq topilmadi');
  if (item.status !== 'kutilmoqda') throw new AppError('Faqat ko‘rib chiqilayotgan yutuqni tahrirlash mumkin.', 409);
  res.render(view('form'), { title: 'Yutuqni tahrirlash', item, types: TYPES.map((v) => ({ value: v, label: typeLabels[v] })), levels: LEVELS.map((v) => ({ value: v, label: levelLabels[v] })), errors: {}, edit: true });
}));

router.post('/iqtidorli_talabalar/:id/tahrirlash', requireRole(...STUDENTS), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const parsed = achievementSchema.safeParse(formData(req.body));
  if (!parsed.success) return res.status(400).render(view('form'), { title: 'Yutuqni tahrirlash', item: { ...formData(req.body), id }, types: TYPES.map((v) => ({ value: v, label: typeLabels[v] })), levels: LEVELS.map((v) => ({ value: v, label: levelLabels[v] })), errors: zodErrors(parsed.error), edit: true });
  const row = await service.updatePending(id, req.user.id, parsed.data);
  if (!row) throw new AppError('Yutuq topilmadi yoki uni tahrirlash mumkin emas.', 409);
  await audit({ req, amal: 'iqtidorli_talabalar.update', obyekt: 'iqtidorli_talabalar_yutuqlar', obyektId: id, yangi: row });
  flash(req, 'ok', 'Yutuq ma’lumotlari yangilandi.');
  res.redirect(`/iqtidorli_talabalar/${id}`);
}));

router.post('/iqtidorli_talabalar/:id/review', requireRole(...MANAGERS), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const item = await service.getById(id);
  if (!item) throw notFound('Yutuq topilmadi');
  if (!(await service.canSeeStudent(req.user, item.student_id, req))) throw forbidden();
  const parsed = reviewSchema.safeParse({ status: req.body.status, izoh: req.body.izoh });
  if (!parsed.success) throw new AppError('Ko‘rib chiqish ma’lumotlari noto‘g‘ri.');
  const updated = await service.review(id, req.user.id, parsed.data.status, parsed.data.izoh);
  if (!updated) throw new AppError('Bu yutuq avval ko‘rib chiqilgan.', 409);
  await audit({ req, amal: 'iqtidorli_talabalar.review', obyekt: 'iqtidorli_talabalar_yutuqlar', obyektId: id, eski: item, yangi: updated });
  flash(req, 'ok', parsed.data.status === 'tasdiqlandi' ? 'Yutuq tasdiqlandi.' : 'Yutuq rad etildi.');
  res.redirect(`/iqtidorli_talabalar/${id}`);
}));

module.exports = {
  name: 'iqtidorli_talabalar',
  title: 'Iqtidorli talabalar',
  router,
  nav: [
    { href: '/iqtidorli_talabalar', label: 'Iqtidorli talabalar', roles: ['student', ...STAFF] },
    { href: '/iqtidorli_talabalar/takliflar', label: 'Menga kelgan takliflar', roles: STUDENTS },
    { href: '/iqtidorli_talabalar/tadbirlar', label: 'Tadbirlar va takliflar', roles: MANAGERS },
  ],
};
