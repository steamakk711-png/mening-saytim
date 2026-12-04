// Eslatmalarim (kalendar/reminder) — hamma foydalanuvchi uchun; Xabar yuborish — faqat administrator
const express = require('express');
const db = require('../../db/pool');
const { ah, flash, idParam, safeBack } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const { today, isYmd, fmtDateTime } = require('../../lib/time');
const svc = require('./service');

const router = express.Router();
const pad = (n) => String(n).padStart(2, '0');

const decorate = (r) => ({
  ...r, qachon: fmtDateTime(r.yuborish_vaqti || r.yuborilgan), turiLabel: svc.TUR_LABEL[r.turi], belgi: svc.TUR_BELGI[r.turi],
  kutmoqda: r.holat === 'rejalangan',
});

// ============ Shaxsiy eslatmalar: kalendar ================================================
router.get('/eslatmalarim', ah(async (req, res) => {
  const kun = isYmd(req.query.kun) ? req.query.kun : null;
  const [kal, royxat, qabul] = await Promise.all([
    svc.oyKalendar(req.user.id, req.query.oy || (kun ? kun.slice(0, 7) : null)),
    svc.shaxsiyRoyxat(req.user.id, kun),
    svc.qabulQilingan(req.user.id),
  ]);
  kal.kunlar = kal.kunlar.map((d) => (d.bosh ? d : { ...d, tanlangan: d.ymd === kun, href: `/eslatmalarim?oy=${kal.oy}&kun=${d.ymd}` }));
  // Formaning boshlang'ich qiymati: tanlangan kun (yoki bugun) va keyingi to'liq soat (Toshkent vaqti)
  const t = Date.now() + 3600_000;
  const soat = `${pad(new Date(t + 5 * 3600_000).getUTCHours())}:00`;
  const sana = kun && kun > today() ? kun : svc.ymdOf(t);
  res.render('eslatmalarim/index', {
    title: 'Eslatmalarim', kal, kun, bugun: today(),
    royxat: royxat.map(decorate), qabul: qabul.map((q) => ({ ...q, qachon: fmtDateTime(q.yuborilgan), turiLabel: svc.TUR_LABEL[q.turi], belgi: svc.TUR_BELGI[q.turi], kerak: q.turi !== 'oddiy' && !q.tasdiqlangan })),
    forma: { sana, soat: kun && kun > today() ? '09:00' : soat, turi: 'oddiy' },
    turlar: svc.TURLAR.map((v) => ({ v, label: svc.TUR_LABEL[v], belgi: svc.TUR_BELGI[v] })),
  });
}));

router.post('/eslatmalarim', ah(async (req, res) => {
  const b = req.body;
  try {
    const id = await svc.create({
      actor: req.user, turi: b.turi, sarlavha: b.sarlavha, matn: b.matn,
      vaqt: svc.vaqtDan(String(b.sana || ''), String(b.soat || '')), auditoriya: { shaxsiy: true }, req,
    });
    flash(req, 'ok', 'Eslatma qo\'yildi — belgilangan vaqtda saytda va Telegramda keladi');
    return res.redirect(`/eslatmalarim?kun=${b.sana}#e${id}`);
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
    return res.redirect(`/eslatmalarim${isYmd(b.sana) ? `?kun=${b.sana}` : ''}`);
  }
}));

router.post('/eslatmalarim/:id/bekor', ah(async (req, res) => {
  try {
    await svc.bekor(req.user, idParam(req.params.id), req);
    flash(req, 'ok', 'Eslatma bekor qilindi');
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
  }
  res.redirect(safeBack(req, '/eslatmalarim'));
}));

router.post('/eslatmalarim/:id/tasdiq', ah(async (req, res) => {
  try {
    await svc.tasdiqla(req.user.id, idParam(req.params.id));
    flash(req, 'ok', 'Tasdiqlandi');
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
  }
  res.redirect(safeBack(req, '/eslatmalarim'));
}));

// ============ Administrator: xabar yuborish (auditoriyaga alohida-alohida) ====================
router.use('/admin/xabarlar', requireRole('admin'));

router.get('/admin/xabarlar', ah(async (req, res) => {
  const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
  const { items, hasNext } = await svc.xabarlar({ page });
  res.render('xabar/royxat', {
    title: 'Xabar yuborish',
    items: items.map((x) => ({ ...decorate(x), kimga: x.kimga, qabul_soni: x.qabul_soni, tasdiqlagan: x.tasdiqlagan, holat: x.holat, id: x.id, xato: x.xato })),
    prev: page > 1 ? page - 1 : null, next: hasNext ? page + 1 : null,
  });
}));

router.get('/admin/xabarlar/yangi', ah(async (req, res) => {
  const [{ rows: fakultetlar }, { rows: guruhlar }] = await Promise.all([
    db.query("SELECT id, nomi FROM bolimlar WHERE turi = 'fakultet' AND status ORDER BY nomi"),
    db.query('SELECT nomi FROM guruhlar ORDER BY nomi'),
  ]);
  res.render('xabar/yangi', {
    title: 'Yangi xabar', fakultetlar, guruhlar,
    turlar: svc.TURLAR.map((v) => ({ v, label: svc.TUR_LABEL[v], belgi: svc.TUR_BELGI[v] })),
    guruhlarRol: [
      { v: 'student', label: 'Talabalar' }, { v: 'tyutor', label: 'Tyutorlar' }, { v: 'dekanat', label: 'Dekanat' },
      { v: 'teacher', label: 'O\'qituvchilar' }, { v: 'xodim', label: 'Bo\'lim xodimlari' }, { v: 'rektorat', label: 'Rektorat' }, { v: 'admin', label: 'Administratorlar' },
    ],
    f: req.query, bugun: today(),
  });
}));

router.post('/admin/xabarlar', ah(async (req, res) => {
  const b = req.body;
  try {
    const auditoriya = await svc.parseAuditoriya(b);
    const vaqt = b.yuborish === 'vaqt' ? svc.vaqtDan(String(b.sana || ''), String(b.soat || '')) : null;
    const id = await svc.create({ actor: req.user, turi: b.turi, sarlavha: b.sarlavha, matn: b.matn, vaqt, auditoriya, req });
    flash(req, 'ok', vaqt ? 'Xabar rejalashtirildi' : 'Xabar yuborilmoqda — bir daqiqa ichida yetkaziladi');
    return res.redirect(`/admin/xabarlar/${id}`);
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
    return res.redirect(`/admin/xabarlar/yangi?${new URLSearchParams({ turi: b.turi || '', sarlavha: b.sarlavha || '', matn: b.matn || '' })}`);
  }
}));

router.get('/admin/xabarlar/:id', ah(async (req, res) => {
  const { e, qabul } = await svc.xabarTafsilot(idParam(req.params.id));
  res.render('xabar/tafsil', {
    title: 'Xabar', e: decorate(e), kimga: e.kimga, qabul: qabul.map((q) => ({ ...q, yuborilganQachon: fmtDateTime(q.yuborilgan), tasdiqQachon: q.tasdiqlangan ? fmtDateTime(q.tasdiqlangan) : '' })),
    tasdiqlagan: qabul.filter((q) => q.tasdiqlangan).length, tasdiqKerak: e.turi !== 'oddiy',
  });
}));

router.post('/admin/xabarlar/:id/bekor', ah(async (req, res) => {
  try {
    await svc.bekor(req.user, idParam(req.params.id), req);
    flash(req, 'ok', 'Xabar bekor qilindi');
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
  }
  res.redirect(`/admin/xabarlar/${idParam(req.params.id)}`);
}));

module.exports = router;
