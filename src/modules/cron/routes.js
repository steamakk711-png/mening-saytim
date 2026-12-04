// Rejalashtirilgan ishlar: Render Cron Job yoki tashqi scheduler chaqiradi
//   curl -X POST -H "X-Cron-Secret: $CRON_SECRET" https://.../internal/cron/kelmadi
const express = require('express');
const crypto = require('node:crypto');
const env = require('../../config/env');
const { autoKelmadi } = require('../navbat/status');

const router = express.Router();

router.use((req, res, next) => {
  const got = Buffer.from(String(req.get('X-Cron-Secret') || ''));
  const want = Buffer.from(String(env.CRON_SECRET || ''));
  if (!env.CRON_SECRET || got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return res.status(401).json({ ok: false });
  }
  next();
});

// BR-07: qabul tugagach hali faol bronlar -> "kelmadi" (har 15 daqiqada)
router.post('/kelmadi', async (req, res, next) => {
  try { res.json({ ok: true, yangilandi: await autoKelmadi() }); } catch (e) { next(e); }
});

// Avtomatik eslatmalar: muddati kelganlarini yuborish (har 1–5 daqiqada).
// Jarayon ichidagi scheduler ishlayotgan bo'lsa ham xavfsiz (FOR UPDATE SKIP LOCKED).
// Render Free uxlab qolganda tashqi cron shu manzilni chaqirib uni uyg'otadi.
router.post('/eslatmalar', async (req, res, next) => {
  try { res.json({ ok: true, ...(await require('../eslatma/service').tick({ forceSync: true })) }); } catch (e) { next(e); }
});

// Telegram outbox: kutayotgan bildirishnomalarni yuborish (jarayon ichidagi ishchi bilan birga ishlasa ham xavfsiz)
router.post('/telegram', async (req, res, next) => {
  try {
    const api = require('../telegram').getApi();
    if (!api) return res.json({ ok: true, ochirilgan: true });
    res.json({ ok: true, ...(await require('../telegram/outbox').processOutbox(api)) });
  } catch (e) { next(e); }
});

// Eskirgan Telegram tokenlarini tozalash
router.post('/tozalash', async (req, res, next) => {
  try {
    const db = require('../../db/pool');
    const { rowCount } = await db.query('DELETE FROM tg_link_tokens WHERE expires_at < now()');
    res.json({ ok: true, ochirildi: rowCount });
  } catch (e) { next(e); }
});

module.exports = router;
