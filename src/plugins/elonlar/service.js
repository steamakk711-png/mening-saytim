// service.js — elonlar plagini biznes mantig'i va ma'lumotlar bazasi amallari
const { z } = require('zod');
const db = require('../../db/pool');
const { audit } = require('../../lib/audit');
const { userScope } = require('../../lib/scope');
const { isYmd, today } = require('../../lib/time');
const { forbidden, notFound } = require('../../lib/http');

const elonSchema = z.object({
  sarlavha: z.string().trim().min(3, 'Sarlavha kamida 3 belgi bo\'lsin').max(200, 'Sarlavha ko\'pi bilan 200 belgi'),
  qisqa_mazmun: z.string().trim().max(500, 'Qisqa mazmun 500 belgidan oshmasin').optional().nullable(),
  toliq_matn: z.string().trim().min(5, 'To\'liq matn kamida 5 belgi bo\'lsin'),
  kategoriya: z.enum(['yangilik', 'imtihon', 'dekanat', 'muhim']),
  daraja: z.enum(['oddiy', 'muhim', 'shoshilinch']).default('oddiy'),
  fakultet_id: z.coerce.number().int().positive().optional().nullable(),
  guruh_id: z.coerce.number().int().positive().optional().nullable(),
  kurs: z.coerce.number().int().min(1).max(6).optional().nullable(),
  amal_muddati: z.string().trim().refine((v) => !v || isYmd(v), 'Sana YYYY-MM-DD ko\'rinishida bo\'lsin').optional().nullable(),
  is_pinned: z.preprocess((v) => v === 'on' || v === true || v === 'true', z.boolean()).default(false),
});

const imtihonSchema = z.object({
  fan_nomi: z.string().trim().min(2, 'Fan nomi kamida 2 belgi'),
  nazorat_turi: z.enum(['oraliq', 'yakuniy', 'qayta']).default('yakuniy'),
  imtihon_sanasi: z.string().trim().refine(isYmd, 'Imtihon sanasi noto\'g\'ri'),
  boshlanish_vaqti: z.string().trim().regex(/^\d{2}:\d{2}$/, 'Boshlanish vaqti HH:MM ko\'rinishida bo\'lsin'),
  tugash_vaqti: z.string().trim().regex(/^\d{2}:\d{2}$/, 'Tugash vaqti HH:MM ko\'rinishida bo\'lsin').optional().nullable(),
  bino_xona: z.string().trim().min(1, 'Bino va xonani kiriting'),
  masul_xodim_id: z.coerce.number().int().positive().optional().nullable(),
});

/** Sana bo'yicha qolgan kunlarni hisoblash (Countdown) */
function hisoblaKunlar(ymdSana) {
  if (!ymdSana) return null;
  const bugun = today();
  if (ymdSana === bugun) {
    return { kun_farqi: 0, kun_matni: 'Bugun!', daraja: 'bugun' };
  }
  const [y1, m1, d1] = bugun.split('-').map(Number);
  const [y2, m2, d2] = ymdSana.split('-').map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  const diffDays = Math.round((ms2 - ms1) / (1000 * 60 * 60 * 24));

  if (diffDays === 1) return { kun_farqi: 1, kun_matni: 'Ertaga', daraja: 'ertaga' };
  if (diffDays > 1) return { kun_farqi: diffDays, kun_matni: `${diffDays} kun qoldi`, daraja: 'kelgusi' };
  return { kun_farqi: diffDays, kun_matni: 'O\'tgan', daraja: 'otgan' };
}

/** Talaba profil ma'lumotlarini olish (fakultet, kurs, guruh) */
async function getStudentProfile(userId) {
  const { rows } = await db.query(
    `SELECT s.user_id, s.guruh, s.kurs, g.id AS guruh_id, g.fakultet_id
       FROM student_info s
       LEFT JOIN guruhlar g ON g.nomi = s.guruh
      WHERE s.user_id = $1 LIMIT 1`,
    [userId],
  );
  return rows[0] || null;
}

/** E'lonlar ro'yxatini olish (foydalanuvchi doirasi va filtrlar asosida) */
async function getElonlar({ user, kategoriya, q, limit = 20, offset = 0, _req }) {
  const params = [];
  let paramIdx = 1;
  const where = ['x.status = TRUE'];

  // Talaba uchun doira filtri
  if (user.role === 'student') {
    const sp = await getStudentProfile(user.id);
    if (sp) {
      params.push(sp.fakultet_id, sp.guruh_id, sp.kurs);
      where.push(`(
        (x.fakultet_id IS NULL AND x.guruh_id IS NULL AND x.kurs IS NULL) OR
        (x.fakultet_id = $${paramIdx}) OR
        (x.guruh_id = $${paramIdx + 1}) OR
        (x.kurs = $${paramIdx + 2})
      )`);
      paramIdx += 3;
    } else {
      where.push('x.fakultet_id IS NULL AND x.guruh_id IS NULL AND x.kurs IS NULL');
    }
  }

  // Kategoriya filtri
  if (kategoriya && ['yangilik', 'imtihon', 'dekanat', 'muhim'].includes(kategoriya)) {
    params.push(kategoriya);
    where.push(`x.kategoriya = $${paramIdx}`);
    paramIdx += 1;
  }

  // Qidiruv
  if (q && q.trim()) {
    params.push(`%${q.trim()}%`);
    where.push(`(x.sarlavha ILIKE $${paramIdx} OR x.qisqa_mazmun ILIKE $${paramIdx} OR x.toliq_matn ILIKE $${paramIdx})`);
    paramIdx += 1;
  }

  params.push(limit, offset);
  const sql = `
    SELECT x.*,
           u.ism AS muallif_ism, u.familiya AS muallif_familiya, u.role AS muallif_rol,
           b.nomi AS fakultet_nomi,
           g.nomi AS guruh_nomi,
           i.fan_nomi, i.nazorat_turi, i.imtihon_sanasi, i.boshlanish_vaqti, i.bino_xona,
           CASE WHEN o.user_id IS NOT NULL THEN TRUE ELSE FALSE END AS oqilgan
      FROM elonlar_xabarlar x
      JOIN users u ON u.id = x.muallif_id
      LEFT JOIN bolimlar b ON b.id = x.fakultet_id
      LEFT JOIN guruhlar g ON g.id = x.guruh_id
      LEFT JOIN elonlar_imtihonlar i ON i.elon_id = x.id
      LEFT JOIN elonlar_oqilganlar o ON o.elon_id = x.id AND o.user_id = $${params.length + 1}
     WHERE ${where.join(' AND ')}
     ORDER BY x.is_pinned DESC, x.created_at DESC
     LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
  `;

  const { rows } = await db.query(sql, [...params, user.id]);

  return rows.map((r) => {
    if (r.kategoriya === 'imtihon' && r.imtihon_sanasi) {
      const kd = hisoblaKunlar(r.imtihon_sanasi);
      return { ...r, taymer: kd };
    }
    return r;
  });
}

/** Bosh sahifa uchun faol muhim ogohlantirish bannerlari */
async function getMuhimBannerlar(user) {
  const params = [user.id];
  let studentWhere = '';

  if (user.role === 'student') {
    const sp = await getStudentProfile(user.id);
    if (sp) {
      params.push(sp.fakultet_id, sp.guruh_id, sp.kurs);
      studentWhere = `AND (
        (x.fakultet_id IS NULL AND x.guruh_id IS NULL AND x.kurs IS NULL) OR
        (x.fakultet_id = $2) OR (x.guruh_id = $3) OR (x.kurs = $4)
      )`;
    } else {
      studentWhere = 'AND x.fakultet_id IS NULL AND x.guruh_id IS NULL AND x.kurs IS NULL';
    }
  }

  const sql = `
    SELECT x.id, x.sarlavha, x.qisqa_mazmun, x.daraja, x.kategoriya, x.amal_muddati, x.created_at,
           CASE WHEN o.user_id IS NOT NULL THEN TRUE ELSE FALSE END AS oqilgan
      FROM elonlar_xabarlar x
      LEFT JOIN elonlar_oqilganlar o ON o.elon_id = x.id AND o.user_id = $1
     WHERE x.status = TRUE
       AND (x.is_pinned = TRUE OR x.daraja = 'shoshilinch' OR x.kategoriya = 'muhim')
       AND (x.amal_muddati IS NULL OR x.amal_muddati >= CURRENT_DATE)
       ${studentWhere}
     ORDER BY x.daraja = 'shoshilinch' DESC, x.is_pinned DESC, x.created_at DESC
     LIMIT 5
  `;
  const { rows } = await db.query(sql, params);
  return rows;
}

/** E'lon tafsiloti */
async function getElonById(id, user) {
  const sql = `
    SELECT x.*,
           u.ism AS muallif_ism, u.familiya AS muallif_familiya, u.role AS muallif_rol,
           b.nomi AS fakultet_nomi,
           g.nomi AS guruh_nomi,
           i.id AS imtihon_id, i.fan_nomi, i.nazorat_turi, i.imtihon_sanasi,
           i.boshlanish_vaqti, i.tugash_vaqti, i.bino_xona, i.masul_xodim_id,
           xm.ism AS masul_ism, xm.familiya AS masul_familiya,
           CASE WHEN o.user_id IS NOT NULL THEN TRUE ELSE FALSE END AS oqilgan
      FROM elonlar_xabarlar x
      JOIN users u ON u.id = x.muallif_id
      LEFT JOIN bolimlar b ON b.id = x.fakultet_id
      LEFT JOIN guruhlar g ON g.id = x.guruh_id
      LEFT JOIN elonlar_imtihonlar i ON i.elon_id = x.id
      LEFT JOIN users xm ON xm.id = i.masul_xodim_id
      LEFT JOIN elonlar_oqilganlar o ON o.elon_id = x.id AND o.user_id = $2
     WHERE x.id = $1
  `;
  const { rows } = await db.query(sql, [id, user.id]);
  if (!rows[0]) throw notFound('E\'lon topilmadi');

  const elon = rows[0];

  // Ko'rishlar sonini oshirish
  await db.query('UPDATE elonlar_xabarlar SET korishlar_soni = korishlar_soni + 1 WHERE id = $1', [id]).catch(() => {});

  // Agar talaba ochsa — avtomatik o'qilgan deb belgilash
  if (user.role === 'student' && !elon.oqilgan) {
    await markAsRead(id, user.id);
    elon.oqilgan = true;
  }

  // Imtihon bo'lsa taymer hisoblash
  if (elon.kategoriya === 'imtihon' && elon.imtihon_sanasi) {
    elon.taymer = hisoblaKunlar(elon.imtihon_sanasi);
  }

  return elon;
}

/** Imtihonlar jadvalini olish */
async function getImtihonlar({ user, sana, guruhId, fakultetId }) {
  const where = ['x.status = TRUE', "x.kategoriya = 'imtihon'"];
  const params = [];
  let pIdx = 1;

  if (sana && isYmd(sana)) {
    params.push(sana);
    where.push(`i.imtihon_sanasi = $${pIdx}`);
    pIdx += 1;
  }

  if (guruhId) {
    params.push(Number(guruhId));
    where.push(`x.guruh_id = $${pIdx}`);
    pIdx += 1;
  } else if (user.role === 'student') {
    const sp = await getStudentProfile(user.id);
    if (sp && sp.guruh_id) {
      params.push(sp.guruh_id);
      where.push(`(x.guruh_id = $${pIdx} OR x.guruh_id IS NULL)`);
      pIdx += 1;
    }
  }

  if (fakultetId) {
    params.push(Number(fakultetId));
    where.push(`x.fakultet_id = $${pIdx}`);
    pIdx += 1;
  }

  const sql = `
    SELECT i.*, x.sarlavha, x.daraja, x.guruh_id, x.kurs,
           g.nomi AS guruh_nomi, b.nomi AS fakultet_nomi,
           xm.ism AS masul_ism, xm.familiya AS masul_familiya
      FROM elonlar_imtihonlar i
      JOIN elonlar_xabarlar x ON x.id = i.elon_id
      LEFT JOIN guruhlar g ON g.id = x.guruh_id
      LEFT JOIN bolimlar b ON b.id = x.fakultet_id
      LEFT JOIN users xm ON xm.id = i.masul_xodim_id
     WHERE ${where.join(' AND ')}
     ORDER BY i.imtihon_sanasi ASC, i.boshlanish_vaqti ASC
  `;
  const { rows } = await db.query(sql, params);

  return rows.map((r) => ({
    ...r,
    taymer: hisoblaKunlar(r.imtihon_sanasi),
  }));
}

/** E'lonni o'qilgan deb belgilash */
async function markAsRead(elonId, userId) {
  await db.query(
    `INSERT INTO elonlar_oqilganlar (user_id, elon_id, oqilgan_vaqt)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id, elon_id) DO NOTHING`,
    [userId, elonId],
  );
}

/** Dekanat va Admin uchun: qaysi talabalar o'qidi, kimlar o'qimadi tahlili */
async function getOqilganlarTahlili(elonId, { user, req }) {
  const { rows: [elon] } = await db.query(
    `SELECT x.*, b.nomi AS fakultet_nomi, g.nomi AS guruh_nomi
       FROM elonlar_xabarlar x
       LEFT JOIN bolimlar b ON b.id = x.fakultet_id
       LEFT JOIN guruhlar g ON g.id = x.guruh_id
      WHERE x.id = $1`,
    [elonId],
  );
  if (!elon) throw notFound('E\'lon topilmadi');

  // Dekanat faqat o'z fakultetini ko'ra oladi
  if (user.role === 'dekanat') {
    const scope = await userScope(user, req);
    if (elon.fakultet_id && elon.fakultet_id !== scope.fakultetId && elon.muallif_id !== user.id) {
      throw forbidden();
    }
  }

  // O'qigan talabalar
  const { rows: oqiganlar } = await db.query(
    `SELECT u.id, u.ism, u.familiya, u.phone, s.guruh, s.kurs, o.oqilgan_vaqt
       FROM elonlar_oqilganlar o
       JOIN users u ON u.id = o.user_id
       LEFT JOIN student_info s ON s.user_id = u.id
      WHERE o.elon_id = $1
      ORDER BY o.oqilgan_vaqt DESC`,
    [elonId],
  );

  // Maqsadli talabalar (O'qimaganlarni topish)
  const targetWhere = ['u.role = \'student\'', 'u.status = TRUE'];
  const targetParams = [elonId];
  let pIdx = 2;

  if (elon.guruh_id) {
    targetParams.push(elon.guruh_id);
    targetWhere.push(`g.id = $${pIdx}`);
    pIdx += 1;
  } else if (elon.fakultet_id) {
    targetParams.push(elon.fakultet_id);
    targetWhere.push(`g.fakultet_id = $${pIdx}`);
    pIdx += 1;
  }

  if (elon.kurs) {
    targetParams.push(elon.kurs);
    targetWhere.push(`s.kurs = $${pIdx}`);
    pIdx += 1;
  }

  const { rows: oqimaganlar } = await db.query(
    `SELECT u.id, u.ism, u.familiya, u.phone, s.guruh, s.kurs
       FROM users u
       JOIN student_info s ON s.user_id = u.id
       LEFT JOIN guruhlar g ON g.nomi = s.guruh
       LEFT JOIN elonlar_oqilganlar o ON o.user_id = u.id AND o.elon_id = $1
      WHERE ${targetWhere.join(' AND ')} AND o.user_id IS NULL
      ORDER BY s.guruh, u.familiya, u.ism`,
    targetParams,
  );

  const jami = oqiganlar.length + oqimaganlar.length;
  const foiz = jami > 0 ? Math.round((oqiganlar.length / jami) * 100) : 0;

  return {
    elon,
    oqiganlar,
    oqimaganlar,
    statistika: {
      jami,
      oqiganlarSoni: oqiganlar.length,
      oqimaganlarSoni: oqimaganlar.length,
      foiz,
    },
  };
}

/** Imtihonni .ics (iCalendar) formatiga aylantirish */
function generateIcs(elon) {
  const cleanDate = (elon.imtihon_sanasi || today()).replace(/-/g, '');
  const startT = (elon.boshlanish_vaqti || '09:00').replace(':', '') + '00';
  const endT = (elon.tugash_vaqti || elon.boshlanish_vaqti || '11:00').replace(':', '') + '00';
  const title = `${elon.fan_nomi || elon.sarlavha} (${elon.nazorat_turi || 'Nazorat'})`;
  const desc = `${elon.sarlavha}\\nBino va xona: ${elon.bino_xona || 'Universitet'}`;
  const loc = elon.bino_xona || 'Universitet';

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Dekanat App//Elonlar Moduli//UZ',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:elon-${elon.id}-${Date.now()}@dekanat.uz`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART;TZID=Asia/Tashkent:${cleanDate}T${startT}`,
    `DTEND;TZID=Asia/Tashkent:${cleanDate}T${endT}`,
    `SUMMARY:${title}`,
    `DESCRIPTION:${desc}`,
    `LOCATION:${loc}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/** Admin va Dekanat boshqaruv ro'yxati */
async function getAdminElonlar({ user, req, kategoriya, q, limit = 20, offset = 0 }) {
  const where = [];
  const params = [];
  let pIdx = 1;

  if (user.role === 'dekanat') {
    const scope = await userScope(user, req);
    if (scope.fakultetId) {
      params.push(scope.fakultetId, user.id);
      where.push(`(x.fakultet_id = $${pIdx} OR x.muallif_id = $${pIdx + 1})`);
      pIdx += 2;
    } else {
      params.push(user.id);
      where.push(`x.muallif_id = $${pIdx}`);
      pIdx += 1;
    }
  }

  if (kategoriya) {
    params.push(kategoriya);
    where.push(`x.kategoriya = $${pIdx}`);
    pIdx += 1;
  }

  if (q && q.trim()) {
    params.push(`%${q.trim()}%`);
    where.push(`(x.sarlavha ILIKE $${pIdx} OR x.toliq_matn ILIKE $${pIdx})`);
    pIdx += 1;
  }

  const whereStr = where.length ? `WHERE ${where.join(' AND ')}` : '';
  params.push(limit, offset);

  const sql = `
    SELECT x.*,
           u.ism AS muallif_ism, u.familiya AS muallif_familiya,
           b.nomi AS fakultet_nomi,
           g.nomi AS guruh_nomi,
           (SELECT COUNT(*) FROM elonlar_oqilganlar o WHERE o.elon_id = x.id) AS oqilganlar_soni
      FROM elonlar_xabarlar x
      JOIN users u ON u.id = x.muallif_id
      LEFT JOIN bolimlar b ON b.id = x.fakultet_id
      LEFT JOIN guruhlar g ON g.id = x.guruh_id
     ${whereStr}
     ORDER BY x.created_at DESC
     LIMIT $${pIdx} OFFSET $${pIdx + 1}
  `;
  const { rows } = await db.query(sql, params);
  return rows;
}

/** Boshqaruv statistikasi */
async function getAdminStats({ user, req }) {
  let scopeFilter = '';
  const params = [];

  if (user.role === 'dekanat') {
    const scope = await userScope(user, req);
    if (scope.fakultetId) {
      params.push(scope.fakultetId, user.id);
      scopeFilter = 'WHERE (fakultet_id = $1 OR muallif_id = $2)';
    } else {
      params.push(user.id);
      scopeFilter = 'WHERE muallif_id = $1';
    }
  }

  const sql = `
    SELECT
      COUNT(*)::int AS jami,
      COUNT(CASE WHEN status THEN 1 END)::int AS faol,
      COUNT(CASE WHEN is_pinned THEN 1 END)::int AS qadalgan,
      COUNT(CASE WHEN kategoriya = 'imtihon' THEN 1 END)::int AS imtihonlar,
      COUNT(CASE WHEN kategoriya = 'muhim' OR daraja = 'shoshilinch' THEN 1 END)::int AS muhimlar
    FROM elonlar_xabarlar
    ${scopeFilter}
  `;
  const { rows } = await db.query(sql, params);
  return rows[0] || { jami: 0, faol: 0, qadalgan: 0, imtihonlar: 0, muhimlar: 0 };
}

/** Yangi e'lon yaratish */
async function createElon(rawBody, { user, req }) {
  if (user.role !== 'admin' && user.role !== 'dekanat') {
    throw forbidden('Faqat admin yoki dekanat e\'lon yarata oladi');
  }

  const data = elonSchema.parse(rawBody);

  // Huquq tekshiruvi: Universitet yangiliklarini faqat admin chiqara oladi
  if (data.kategoriya === 'yangilik' && user.role !== 'admin') {
    throw forbidden('Universitet yangiliklarini faqat administrator yarata oladi');
  }

  // Dekanat faqat o'z fakultetiga yoki umumiy e'lon chiqara oladi
  if (user.role === 'dekanat') {
    const scope = await userScope(user, req);
    if (data.fakultet_id && data.fakultet_id !== scope.fakultetId) {
      throw forbidden('Siz faqat o\'z fakultetingizga e\'lon biriktira olasiz');
    }
    if (!data.fakultet_id) {
      data.fakultet_id = scope.fakultetId;
    }
  }

  let imtihonData = null;
  if (data.kategoriya === 'imtihon') {
    imtihonData = imtihonSchema.parse(rawBody);
  }

  return await db.tx(async (client) => {
    const { rows: [newElon] } = await client.query(
      `INSERT INTO elonlar_xabarlar (
         sarlavha, qisqa_mazmun, toliq_matn, kategoriya, daraja,
         fakultet_id, guruh_id, kurs, muallif_id, is_pinned, amal_muddati, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE)
       RETURNING *`,
      [
        data.sarlavha,
        data.qisqa_mazmun || null,
        data.toliq_matn,
        data.kategoriya,
        data.daraja,
        data.fakultet_id || null,
        data.guruh_id || null,
        data.kurs || null,
        user.id,
        data.is_pinned,
        data.amal_muddati || null,
      ],
    );

    if (imtihonData) {
      await client.query(
        `INSERT INTO elonlar_imtihonlar (
           elon_id, fan_nomi, nazorat_turi, imtihon_sanasi,
           boshlanish_vaqti, tugash_vaqti, bino_xona, masul_xodim_id
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          newElon.id,
          imtihonData.fan_nomi,
          imtihonData.nazorat_turi,
          imtihonData.imtihon_sanasi,
          imtihonData.boshlanish_vaqti,
          imtihonData.tugash_vaqti || null,
          imtihonData.bino_xona,
          imtihonData.masul_xodim_id || null,
        ],
      );
    }

    await audit({
      client,
      req,
      amal: 'elonlar.create',
      obyekt: 'elonlar_xabarlar',
      obyektId: newElon.id,
      yangi: { sarlavha: data.sarlavha, kategoriya: data.kategoriya, daraja: data.daraja },
    });

    return newElon;
  });
}

/** E'lonni tahrirlash */
async function updateElon(id, rawBody, { user, req }) {
  const { rows: [eski] } = await db.query('SELECT * FROM elonlar_xabarlar WHERE id = $1', [id]);
  if (!eski) throw notFound('E\'lon topilmadi');

  if (user.role !== 'admin') {
    if (user.role === 'dekanat') {
      const scope = await userScope(user, req);
      if (eski.fakultet_id !== scope.fakultetId && eski.muallif_id !== user.id) {
        throw forbidden('Bu e\'lonni tahrirlash uchun ruxsatingiz yo\'q');
      }
    } else {
      throw forbidden();
    }
  }

  const data = elonSchema.parse(rawBody);

  if (data.kategoriya === 'yangilik' && user.role !== 'admin') {
    throw forbidden('Universitet yangiliklarini faqat administrator tahrirlay oladi');
  }

  let imtihonData = null;
  if (data.kategoriya === 'imtihon') {
    imtihonData = imtihonSchema.parse(rawBody);
  }

  return await db.tx(async (client) => {
    const { rows: [updated] } = await client.query(
      `UPDATE elonlar_xabarlar
          SET sarlavha = $1, qisqa_mazmun = $2, toliq_matn = $3, kategoriya = $4,
              daraja = $5, fakultet_id = $6, guruh_id = $7, kurs = $8,
              is_pinned = $9, amal_muddati = $10, updated_at = now()
        WHERE id = $11
        RETURNING *`,
      [
        data.sarlavha,
        data.qisqa_mazmun || null,
        data.toliq_matn,
        data.kategoriya,
        data.daraja,
        data.fakultet_id || null,
        data.guruh_id || null,
        data.kurs || null,
        data.is_pinned,
        data.amal_muddati || null,
        id,
      ],
    );

    if (imtihonData) {
      const { rows: [bor] } = await client.query('SELECT id FROM elonlar_imtihonlar WHERE elon_id = $1', [id]);
      if (bor) {
        await client.query(
          `UPDATE elonlar_imtihonlar
              SET fan_nomi = $1, nazorat_turi = $2, imtihon_sanasi = $3,
                  boshlanish_vaqti = $4, tugash_vaqti = $5, bino_xona = $6, masul_xodim_id = $7
            WHERE elon_id = $8`,
          [
            imtihonData.fan_nomi,
            imtihonData.nazorat_turi,
            imtihonData.imtihon_sanasi,
            imtihonData.boshlanish_vaqti,
            imtihonData.tugash_vaqti || null,
            imtihonData.bino_xona,
            imtihonData.masul_xodim_id || null,
            id,
          ],
        );
      } else {
        await client.query(
          `INSERT INTO elonlar_imtihonlar (
             elon_id, fan_nomi, nazorat_turi, imtihon_sanasi,
             boshlanish_vaqti, tugash_vaqti, bino_xona, masul_xodim_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            imtihonData.fan_nomi,
            imtihonData.nazorat_turi,
            imtihonData.imtihon_sanasi,
            imtihonData.boshlanish_vaqti,
            imtihonData.tugash_vaqti || null,
            imtihonData.bino_xona,
            imtihonData.masul_xodim_id || null,
          ],
        );
      }
    } else {
      await client.query('DELETE FROM elonlar_imtihonlar WHERE elon_id = $1', [id]);
    }

    await audit({
      client,
      req,
      amal: 'elonlar.update',
      obyekt: 'elonlar_xabarlar',
      obyektId: id,
      eski,
      yangi: updated,
    });

    return updated;
  });
}

/** Pin / unpin holatini almashtirish */
async function togglePin(id, { user, req }) {
  const { rows: [e] } = await db.query('SELECT id, is_pinned, fakultet_id, muallif_id FROM elonlar_xabarlar WHERE id = $1', [id]);
  if (!e) throw notFound('E\'lon topilmadi');

  if (user.role !== 'admin') {
    if (user.role === 'dekanat') {
      const scope = await userScope(user, req);
      if (e.fakultet_id !== scope.fakultetId && e.muallif_id !== user.id) throw forbidden();
    } else {
      throw forbidden();
    }
  }

  const { rows: [yangi] } = await db.query(
    'UPDATE elonlar_xabarlar SET is_pinned = NOT is_pinned, updated_at = now() WHERE id = $1 RETURNING *',
    [id],
  );

  await audit({
    req,
    amal: 'elonlar.pin',
    obyekt: 'elonlar_xabarlar',
    obyektId: id,
    yangi: { is_pinned: yangi.is_pinned },
  });

  return yangi;
}

/** Status (faol / nofaol) almashtirish */
async function toggleStatus(id, { user, req }) {
  const { rows: [e] } = await db.query('SELECT id, status, fakultet_id, muallif_id FROM elonlar_xabarlar WHERE id = $1', [id]);
  if (!e) throw notFound('E\'lon topilmadi');

  if (user.role !== 'admin') {
    if (user.role === 'dekanat') {
      const scope = await userScope(user, req);
      if (e.fakultet_id !== scope.fakultetId && e.muallif_id !== user.id) throw forbidden();
    } else {
      throw forbidden();
    }
  }

  const { rows: [yangi] } = await db.query(
    'UPDATE elonlar_xabarlar SET status = NOT status, updated_at = now() WHERE id = $1 RETURNING *',
    [id],
  );

  await audit({
    req,
    amal: 'elonlar.status',
    obyekt: 'elonlar_xabarlar',
    obyektId: id,
    yangi: { status: yangi.status },
  });

  return yangi;
}

/** E'lonni o'chirish */
async function deleteElon(id, { user, req }) {
  const { rows: [eski] } = await db.query('SELECT * FROM elonlar_xabarlar WHERE id = $1', [id]);
  if (!eski) throw notFound('E\'lon topilmadi');

  if (user.role !== 'admin') {
    if (user.role === 'dekanat') {
      const scope = await userScope(user, req);
      if (eski.fakultet_id !== scope.fakultetId && eski.muallif_id !== user.id) throw forbidden();
    } else {
      throw forbidden();
    }
  }

  await db.query('DELETE FROM elonlar_xabarlar WHERE id = $1', [id]);

  await audit({
    req,
    amal: 'elonlar.delete',
    obyekt: 'elonlar_xabarlar',
    obyektId: id,
    eski,
  });

  return true;
}

module.exports = {
  getElonlar,
  getMuhimBannerlar,
  getElonById,
  getImtihonlar,
  markAsRead,
  getOqilganlarTahlili,
  generateIcs,
  getAdminElonlar,
  getAdminStats,
  createElon,
  updateElon,
  togglePin,
  toggleStatus,
  deleteElon,
  getStudentProfile,
};
