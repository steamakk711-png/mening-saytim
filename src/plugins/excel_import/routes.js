const express = require('express');
const { ah, flash, forbidden, AppError } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const svc = require('./service');

const router = express.Router();

// Multipart fayl va _csrf token app.js dagi maxsus middleware orqali xotirada ajratiladi.
function receiveExcel(req, res, next) {
  if (!req.excelBuffer) return next(new AppError('Excel fayl tanlanmadi.'));
  return next();
}

router.use('/admin/excel-import', requireRole('admin', 'dekanat'));
router.get('/admin/excel-import', (req, res) => res.render('excel-import/index', { title: 'Excel orqali import' }));
router.get('/admin/excel-import/shablon', ah(async (req, res) => {
  const buffer = await svc.makeTemplate();
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="dekanat-import-shablon.xlsx"',
  });
  res.send(Buffer.from(buffer));
}));
router.post('/admin/excel-import/preview', receiveExcel, ah(async (req, res) => {
  const parsed = await svc.parseWorkbook(req.excelBuffer, req.user, req);
  const batchId = await svc.createBatch(req.user.id, parsed);
  res.render('excel-import/preview', {
    title: 'Excel import — tekshiruv', batchId,
    counts: Object.entries(parsed.counts).map(([name, count]) => ({ name, count })),
    errors: parsed.errors, hasErrors: parsed.errors.length > 0,
  });
}));
router.post('/admin/excel-import/:id/confirm', ah(async (req, res) => {
  if (!['admin', 'dekanat'].includes(req.user.role)) throw forbidden();
  try {
    const result = await svc.confirmBatch(req.params.id, req.user, req);
    flash(req, 'ok', `Import yakunlandi: ${result.fakultet} fakultet, ${result.yonalish} yo‘nalish, ${result.guruh} guruh, ${result.talaba} talaba qo‘shildi.`);
    res.redirect('/admin/excel-import');
  } catch (e) {
    if (e.code === '23505') throw new AppError('Import vaqtida takroriy ma’lumot aniqlandi. Excelni yangilab, qayta yuklang.');
    throw e;
  }
}));
module.exports = router;
