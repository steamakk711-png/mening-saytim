// Admin: eslatmalar tarixi va xatolar (faqat administrator)
const express = require('express');
const db = require('../../db/pool');
const { ah } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const { fmtDateTime, fmtDate } = require('../../lib/time');

const router = express.Router();
router.use('/admin/eslatmalar', requireRole('admin'));

const HOLATLAR = ['kutmoqda', 'yuborildi', 'bekor', 'xato'];
const TURLAR = ['navbat_oldin', 'navbat_kutish'];
const PAGE = 50;

router.get('/admin/eslatmalar', ah(async (req, res) => {
  const f = {
    holat: HOLATLAR.includes(req.query.holat) ? req.query.holat : '',
    turi: TURLAR.includes(req.query.turi) ? req.query.turi : '',
  };
  const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
  const where = [];
  const p = [];
  if (f.holat) { p.push(f.holat); where.push(`j.holat = $${p.length}`); }
  if (f.turi) { p.push(f.turi); where.push(`j.turi = $${p.length}`); }

  const [{ rows }, { rows: sanoq }] = await Promise.all([
    db.query(
      `SELECT j.*, u.familiya, u.ism, u.login, n.sana, n.navbat_raqami
         FROM reminder_jobs j
         JOIN users u ON u.id = j.user_id
         LEFT JOIN navbatlar n ON j.bogliq_jadval = 'navbatlar' AND n.id = j.bogliq_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY j.yuborish_vaqti DESC, j.id DESC LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`, p),
    db.query('SELECT holat, count(*)::int AS n FROM reminder_jobs GROUP BY holat'),
  ]);
  const jami = Object.fromEntries(HOLATLAR.map((h) => [h, 0]));
  for (const r of sanoq) jami[r.holat] = r.n;

  const items = rows.slice(0, PAGE).map((r) => ({
    ...r,
    rejalangan: fmtDateTime(r.yuborish_vaqti),
    yuborilganVaqt: fmtDateTime(r.yuborilgan),
    navbatSana: r.sana ? fmtDate(r.sana) : '',
  }));
  res.render('eslatma/tarix', {
    title: 'Eslatmalar tarixi', items, f, jami,
    page, prev: page > 1 ? page - 1 : null, next: rows.length > PAGE ? page + 1 : null,
  });
}));

module.exports = router;
