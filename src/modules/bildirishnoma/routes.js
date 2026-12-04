// Bildirishnomalar sahifasi — kirgan har bir foydalanuvchi uchun (faqat o'zinikilar)
const express = require('express');
const { ah, flash, idParam, safeBack } = require('../../lib/http');
const svc = require('./service');

const router = express.Router();

router.get('/bildirishnomalar', ah(async (req, res) => {
  const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
  const faqatOqilmagan = req.query.filtr === 'oqilmagan';
  const { items, hasNext } = await svc.list(req.user.id, { page, faqatOqilmagan });
  res.render('bildirishnoma/list', {
    title: 'Bildirishnomalar', items, faqatOqilmagan, page,
    prev: page > 1 ? page - 1 : null, next: hasNext ? page + 1 : null,
    filtr: faqatOqilmagan ? 'oqilmagan' : '',
  });
}));

router.post('/bildirishnomalar/oqildi', ah(async (req, res) => {
  const n = await svc.markAllRead(req.user.id);
  flash(req, 'ok', n ? `${n} ta bildirishnoma o'qilgan deb belgilandi` : 'O\'qilmagan bildirishnoma yo\'q');
  res.redirect('/bildirishnomalar');
}));

router.post('/bildirishnomalar/:id/oqildi', ah(async (req, res) => {
  await svc.markRead(req.user.id, idParam(req.params.id));   // boshqaning ID'si — hech narsa o'zgarmaydi
  res.redirect(safeBack(req, '/bildirishnomalar'));
}));

module.exports = router;
