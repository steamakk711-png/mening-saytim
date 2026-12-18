// routes.js — elonlar plagini marshrutlari
const express = require('express');
const { ah, flash, idParam, safeBack, zodErrors } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const opts = require('../../lib/options');
const db = require('../../db/pool');
const service = require('./service');

const router = express.Router();

/** 1. E'lonlar bosh sahifasi (lentasi) */
router.get('/elonlar', ah(async (req, res) => {
  const kategoriya = req.query.kategoriya || null;
  const q = req.query.q || '';

  const [elonlar, bannerlar] = await Promise.all([
    service.getElonlar({ user: req.user, kategoriya, q, _req: req }),
    service.getMuhimBannerlar(req.user),
  ]);

  res.render('elonlar/index', {
    title: 'E\'lonlar va xabarnomalar',
    elonlar,
    bannerlar,
    kategoriya,
    q,
    me: req.user,
  });
}));

/** 2. Imtihon sanalari jadvali */
router.get('/elonlar/imtihonlar', ah(async (req, res) => {
  const sana = req.query.sana || null;
  const guruhId = req.query.guruh || null;
  const fakultetId = req.query.fakultet || null;

  const [imtihonlar, guruhlar, fakultetlar] = await Promise.all([
    service.getImtihonlar({ user: req.user, sana, guruhId, fakultetId }),
    opts.managedGuruhlar(req.user, req).catch(() => []),
    opts.fakultetlar(req.user, req).catch(() => []),
  ]);

  res.render('elonlar/imtihonlar', {
    title: 'Imtihon sanalari',
    imtihonlar,
    guruhlar,
    fakultetlar,
    filtrlanganSana: sana,
    tanlanganGuruh: guruhId,
    tanlanganFakultet: fakultetId,
  });
}));

/** 3. Imtihonni shaxsiy kalendarga yuklash (.ics fayl) */
router.get('/elonlar/:id/kalendar.ics', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const elon = await service.getElonById(id, req.user);

  const icsData = service.generateIcs(elon);
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="imtihon-${id}.ics"`);
  res.send(icsData);
}));

/** 4. Muhim ogohlantirishlar ro'yxati */
router.get('/elonlar/muhim', ah(async (req, res) => {
  const elonlar = await service.getElonlar({
    user: req.user,
    kategoriya: 'muhim',
    _req: req,
  });

  res.render('elonlar/index', {
    title: 'Muhim ogohlantirishlar',
    elonlar,
    bannerlar: [],
    kategoriya: 'muhim',
    faqatMuhim: true,
  });
}));

/** 5. E'lon tafsiloti */
router.get('/elonlar/:id', ah(async (req, res) => {
  const id = idParam(req.params.id);
  const elon = await service.getElonById(id, req.user);

  res.render('elonlar/show', {
    title: elon.sarlavha,
    elon,
  });
}));

/** 6. E'lonni o'qilgan deb belgilash (htmx yoki oddiy POST) */
router.post('/elonlar/:id/oqildi', ah(async (req, res) => {
  const id = idParam(req.params.id);
  await service.markAsRead(id, req.user.id);

  if (req.headers['hx-request']) {
    return res.send('<span class="badge b-on">✓ O\'qildi</span>');
  }

  flash(req, 'ok', 'E\'lon bilan tanishganingiz belgilandi');
  res.redirect(`/elonlar/${id}`);
}));

/** =====================================================================
 *  Admin va Dekanat Boshqaruv Qismi
 *  ===================================================================== */

/** 7. Boshqaruv paneli ro'yxati */
router.get('/admin/elonlar', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const kategoriya = req.query.kategoriya || null;
  const q = req.query.q || '';

  const [elonlar, stats] = await Promise.all([
    service.getAdminElonlar({ user: req.user, req, kategoriya, q }),
    service.getAdminStats({ user: req.user, req }),
  ]);

  res.render('elonlar/admin-list', {
    title: 'E\'lonlar boshqaruvi',
    elonlar,
    stats,
    kategoriya,
    q,
  });
}));

/** 8. Yangi e'lon yaratish sahifasi */
router.get('/admin/elonlar/yangi', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const [guruhlar, fakultetlar, xodimlar] = await Promise.all([
    opts.managedGuruhlar(req.user, req),
    opts.fakultetlar(req.user, req),
    db.query(
      `SELECT id, ism, familiya, role FROM users
        WHERE role IN ('teacher', 'dekanat', 'xodim') AND status = TRUE
        ORDER BY familiya, ism`,
    ).then((r) => r.rows),
  ]);

  res.render('elonlar/form', {
    title: 'Yangi e\'lon yaratish',
    elon: { kategoriya: req.query.kategoriya || 'yangilik', daraja: 'oddiy', status: true },
    guruhlar,
    fakultetlar,
    xodimlar,
    isNew: true,
  });
}));

/** 9. Yangi e'lonni saqlash */
router.post('/admin/elonlar', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  try {
    const newElon = await service.createElon(req.body, { user: req.user, req });
    flash(req, 'ok', 'E\'lon muvaffaqiyatli chop etildi');
    res.redirect(`/elonlar/${newElon.id}`);
  } catch (err) {
    if (err.name === 'ZodError') {
      const [guruhlar, fakultetlar, xodimlar] = await Promise.all([
        opts.managedGuruhlar(req.user, req),
        opts.fakultetlar(req.user, req),
        db.query(
          `SELECT id, ism, familiya, role FROM users
            WHERE role IN ('teacher', 'dekanat', 'xodim') AND status = TRUE
            ORDER BY familiya, ism`,
        ).then((r) => r.rows),
      ]);

      return res.status(400).render('elonlar/form', {
        title: 'Yangi e\'lon yaratish',
        elon: req.body,
        errors: zodErrors(err),
        guruhlar,
        fakultetlar,
        xodimlar,
        isNew: true,
      });
    }
    throw err;
  }
}));

/** 10. E'lonni o'qiganlar tahlili va monitoringi (Dekanat / Admin) */
router.get('/admin/elonlar/:id/oqiganlar', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const tahlil = await service.getOqilganlarTahlili(id, { user: req.user, req });

  res.render('elonlar/oqiganlar', {
    title: `O'qiganlar tahlili: ${tahlil.elon.sarlavha}`,
    elon: tahlil.elon,
    oqiganlar: tahlil.oqiganlar,
    oqimaganlar: tahlil.oqimaganlar,
    statistika: tahlil.statistika,
  });
}));

/** 11. E'lonni tahrirlash sahifasi */
router.get('/admin/elonlar/:id/tahrirlash', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const [elon, guruhlar, fakultetlar, xodimlar] = await Promise.all([
    service.getElonById(id, req.user),
    opts.managedGuruhlar(req.user, req),
    opts.fakultetlar(req.user, req),
    db.query(
      `SELECT id, ism, familiya, role FROM users
        WHERE role IN ('teacher', 'dekanat', 'xodim') AND status = TRUE
        ORDER BY familiya, ism`,
    ).then((r) => r.rows),
  ]);

  res.render('elonlar/form', {
    title: 'E\'lonni tahrirlash',
    elon,
    guruhlar,
    fakultetlar,
    xodimlar,
    isNew: false,
  });
}));

/** 12. E'lonni yangilash */
router.post('/admin/elonlar/:id', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  try {
    await service.updateElon(id, req.body, { user: req.user, req });
    flash(req, 'ok', 'E\'lon yangilandi');
    res.redirect(`/elonlar/${id}`);
  } catch (err) {
    if (err.name === 'ZodError') {
      const [guruhlar, fakultetlar, xodimlar] = await Promise.all([
        opts.managedGuruhlar(req.user, req),
        opts.fakultetlar(req.user, req),
        db.query(
          `SELECT id, ism, familiya, role FROM users
            WHERE role IN ('teacher', 'dekanat', 'xodim') AND status = TRUE
            ORDER BY familiya, ism`,
        ).then((r) => r.rows),
      ]);

      return res.status(400).render('elonlar/form', {
        title: 'E\'lonni tahrirlash',
        elon: { ...req.body, id },
        errors: zodErrors(err),
        guruhlar,
        fakultetlar,
        xodimlar,
        isNew: false,
      });
    }
    throw err;
  }
}));

/** 13. Yuqoriga qadash (pin/unpin) */
router.post('/admin/elonlar/:id/pin', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const updated = await service.togglePin(id, { user: req.user, req });

  if (req.headers['hx-request']) {
    return res.send(
      updated.is_pinned
        ? '<span class="badge b-on">Qadalgan</span>'
        : '<span class="badge b-off">Oddiy</span>',
    );
  }

  flash(req, 'ok', updated.is_pinned ? 'E\'lon yuqoriga qadaldi' : 'E\'lon qadashdan olindi');
  res.redirect(safeBack(req, '/admin/elonlar'));
}));

/** 14. Faol/Nofaol holatni o'zgartirish */
router.post('/admin/elonlar/:id/status', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  const updated = await service.toggleStatus(id, { user: req.user, req });

  if (req.headers['hx-request']) {
    return res.send(
      updated.status
        ? '<span class="badge b-on">Faol</span>'
        : '<span class="badge b-off">Nofaol</span>',
    );
  }

  flash(req, 'ok', updated.status ? 'E\'lon faollashtirildi' : 'E\'lon nofaol qilindi');
  res.redirect(safeBack(req, '/admin/elonlar'));
}));

/** 15. E'lonni o'chirish */
router.post('/admin/elonlar/:id/ochirish', requireRole('admin', 'dekanat'), ah(async (req, res) => {
  const id = idParam(req.params.id);
  await service.deleteElon(id, { user: req.user, req });
  flash(req, 'ok', 'E\'lon o\'chirildi');
  res.redirect('/admin/elonlar');
}));

module.exports = router;
