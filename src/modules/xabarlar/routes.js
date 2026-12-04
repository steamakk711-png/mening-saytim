// Xabar yuborish — administrator, dekanat (o'z fakulteti) va tyutor (o'z guruhlari) uchun.
//  Kimga: hammaga / faqat talabalarga / bitta yoki bir nechta aniq odamga / dekan yoki zamdekanga alohida / boshqa rollarga.
//  Doira (kim kimga yubora oladi) service.cheklash() da SERVER tomonida majburlanadi — formaga ishonilmaydi.
//  O'ziga eslatma qo'yish — alohida: /eslatmalarim (kalendar).
const express = require('express');
const db = require('../../db/pool');
const { ah, flash, idParam } = require('../../lib/http');
const { requireRole } = require('../../middleware/rbac');
const { userScope } = require('../../lib/scope');
const { today, fmtDateTime } = require('../../lib/time');
const svc = require('../eslatmalarim/service');

const router = express.Router();
router.use('/xabarlar', requireRole(...svc.SENDER_ROLES));

const decorate = (r) => ({ ...r, qachon: fmtDateTime(r.yuborish_vaqti || r.yuborilgan), turiLabel: svc.TUR_LABEL[r.turi], belgi: svc.TUR_BELGI[r.turi], kutmoqda: r.holat === 'rejalangan' });
const turlar = () => svc.TURLAR.map((v) => ({ v, label: svc.TUR_LABEL[v], belgi: svc.TUR_BELGI[v] }));

/** Yuboruvchi roliga mos tanlov ro'yxati va talaba filtrlari */
async function formaMalumot(actor, req) {
  if (actor.role === 'admin') {
    const [{ rows: fakultetlar }, { rows: guruhlar }] = await Promise.all([
      db.query("SELECT id, nomi FROM bolimlar WHERE turi = 'fakultet' AND status ORDER BY nomi"),
      db.query('SELECT nomi FROM guruhlar ORDER BY nomi'),
    ]);
    return {
      fakultetlar, guruhlar,
      izoh: 'Kimga yuborishni tanlang. Bir nechta belgilasangiz — hammasiga bir marta yuboriladi',
      rolHint: 'Dekan / zamdekan — «Dekanat» bo\'limi xodimlaridan lavozimi shunday yozilganlar. Rektorat — turi «Rektorat» bo\'lgan bo\'limdagi xodimlar.',
      rollarOpt: [
        { v: 'hamma', label: 'Hammaga' }, { v: 'student', label: 'Talabalar' }, { v: 'tyutor', label: 'Tyutorlar' },
        { v: 'dekanat', label: 'Butun dekanat' }, { v: 'dekan', label: 'Faqat dekan' }, { v: 'zamdekan', label: 'Faqat zamdekan (dekan o\'rinbosari)' },
        { v: 'teacher', label: 'O\'qituvchilar' }, { v: 'xodim', label: 'Bo\'lim xodimlari' }, { v: 'rektorat', label: 'Rektorat' }, { v: 'admin', label: 'Administratorlar' },
      ],
    };
  }
  if (actor.role === 'dekanat') {
    const sc = await userScope(actor, req);
    const { rows: guruhlar } = sc.fakultetId
      ? await db.query('SELECT nomi FROM guruhlar WHERE fakultet_id = $1 ORDER BY nomi', [sc.fakultetId]) : { rows: [] };
    return {
      fakultetlar: null, guruhlar,
      izoh: 'Faqat o\'z fakultetingizdagi foydalanuvchilarga yuborasiz',
      rolHint: null,
      rollarOpt: [
        { v: 'hamma', label: 'Hammaga (fakultetim)' }, { v: 'student', label: 'Talabalar' }, { v: 'tyutor', label: 'Tyutorlar' },
        { v: 'dekanat', label: 'Butun dekanat' }, { v: 'dekan', label: 'Faqat dekan' }, { v: 'zamdekan', label: 'Faqat zamdekan' },
        { v: 'teacher', label: 'O\'qituvchilar' }, { v: 'xodim', label: 'Bo\'lim xodimlari' },
      ],
    };
  }
  const { rows: guruhlar } = await db.query('SELECT guruh AS nomi FROM tyutor_guruh WHERE tyutor_id = $1 ORDER BY guruh', [actor.id]);
  return {
    fakultetlar: null, guruhlar,
    izoh: 'O\'z guruhlaringiz talabalariga yuborasiz',
    rolHint: null,
    rollarOpt: [{ v: 'student', label: 'Guruhlarimdagi talabalar' }],
  };
}

router.get('/xabarlar', ah(async (req, res) => {
  const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
  const { items, hasNext } = await svc.xabarlar({ page, yaratuvchiId: req.user.role === 'admin' ? null : req.user.id });
  res.render('xabarlar/royxat', {
    title: 'Xabar yuborish',
    items: items.map((x) => ({ ...decorate(x), kimga: x.kimga, qabul_soni: x.qabul_soni, tasdiqlagan: x.tasdiqlagan, holat: x.holat, id: x.id, xato: x.xato })),
    prev: page > 1 ? page - 1 : null, next: hasNext ? page + 1 : null,
  });
}));

router.get('/xabarlar/yangi', ah(async (req, res) => {
  const forma = await formaMalumot(req.user, req);
  // /xabarlar/yangi?user_id=12 — foydalanuvchi kartasidan: shu odam oldindan tanlangan (huquq tekshiriladi)
  let tanlangan = [];
  const uid = Number(req.query.user_id);
  if (Number.isSafeInteger(uid) && uid > 0) {
    try {
      await svc.cheklash(req.user, { users: [uid], rollar: [] }, req);
      const { rows: [u] } = await db.query('SELECT id, familiya, ism, login FROM users WHERE id = $1 AND status', [uid]);
      if (u) tanlangan = [{ id: u.id, label: `${u.familiya} ${u.ism} (${u.login})` }];
    } catch (e) { if (!e.expose) throw e; }
  }
  res.render('xabarlar/yangi', {
    title: 'Yangi xabar', ...forma, tanlangan, turlar: turlar(), f: req.query, bugun: today(),
    presetlar: ['Dekanatga kelib keting', 'Hujjatlaringizni olib keling', 'Muhim e\'lon'].map((t) => ({ t, q: encodeURIComponent(t) })),
  });
}));

// htmx: qabul qiluvchini qidirish (faqat yuboruvchi yubora oladiganlar)
router.get('/xabarlar/qidiruv', ah(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const items = q.length >= 2 ? await svc.qidiruv(req.user, q, req) : [];
  res.render('xabarlar/qidiruv', { layout: false, items, qisqa: q.length < 2 });
}));

router.post('/xabarlar', ah(async (req, res) => {
  const b = req.body;
  try {
    const auditoriya = await svc.parseAuditoriya(b);
    if (b.nusxa === '1') auditoriya.users = [...new Set([...(auditoriya.users || []), req.user.id])];   // o'ziga ham nusxa
    const vaqt = b.yuborish === 'vaqt' ? svc.vaqtDan(String(b.sana || ''), String(b.soat || '')) : null;
    const id = await svc.create({ actor: req.user, turi: b.turi, sarlavha: b.sarlavha, matn: b.matn, vaqt, auditoriya, req });
    flash(req, 'ok', vaqt ? 'Xabar rejalashtirildi' : 'Xabar yuborilmoqda — bir daqiqa ichida yetkaziladi');
    return res.redirect(`/xabarlar/${id}`);
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
    return res.redirect(`/xabarlar/yangi?${new URLSearchParams({ turi: b.turi || '', sarlavha: b.sarlavha || '', matn: b.matn || '' })}`);
  }
}));

router.get('/xabarlar/:id', ah(async (req, res) => {
  const { e, qabul } = await svc.xabarTafsilot(idParam(req.params.id), req.user);
  res.render('xabarlar/tafsil', {
    title: 'Xabar', e: decorate(e), kimga: e.kimga,
    qabul: qabul.map((q) => ({ ...q, yuborilganQachon: fmtDateTime(q.yuborilgan), tasdiqQachon: q.tasdiqlangan ? fmtDateTime(q.tasdiqlangan) : '' })),
    tasdiqlagan: qabul.filter((q) => q.tasdiqlangan).length, tasdiqKerak: e.turi !== 'oddiy',
  });
}));

router.post('/xabarlar/:id/bekor', ah(async (req, res) => {
  const id = idParam(req.params.id);
  try {
    await svc.bekor(req.user, id, req);
    flash(req, 'ok', 'Xabar bekor qilindi');
  } catch (e) {
    if (!e.expose) throw e;
    flash(req, 'err', e.message);
  }
  res.redirect(`/xabarlar/${id}`);
}));

module.exports = router;
