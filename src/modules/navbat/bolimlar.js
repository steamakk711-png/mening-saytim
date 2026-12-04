// Navbatga yozilish uchun ro'yxatlar (veb ustasi va Telegram bot ikkalasi ishlatadi)
const db = require('../../db/pool');
const { subtree } = require('../../lib/scope');

/** Navbatga yozish mumkin bo'lgan bo'limlar (faol shablonlari bor); o'z fakulteti yuqorida */
async function bookableBolimlar(student) {
  const { rows } = await db.query(
    `SELECT b.id, b.nomi, b.turi, b.xona, p.nomi AS parent, count(DISTINCT q.xodim_id)::int AS xodimlar
       FROM bolimlar b
       JOIN qabul_vaqti q ON q.bolim_id = b.id AND q.status
       JOIN users u ON u.id = q.xodim_id AND u.status
       LEFT JOIN bolimlar p ON p.id = b.parent_id
      WHERE b.status
      GROUP BY b.id, p.nomi ORDER BY b.nomi`);
  const { rows: [g] } = await db.query(
    'SELECT g.fakultet_id FROM student_info s JOIN guruhlar g ON g.nomi = s.guruh WHERE s.user_id = $1', [student.id]);
  const mine = g ? new Set(await subtree(g.fakultet_id)) : new Set();
  const rank = (b) => (mine.has(b.id) ? (b.turi === 'dekanat' ? 0 : 1) : 2);
  return rows.map((b) => ({ ...b, meniki: mine.has(b.id) })).sort((a, b) => rank(a) - rank(b) || a.nomi.localeCompare(b.nomi));
}

/** Bo'limdagi qabul qiluvchi xodimlar va ularning qabul kunlari */
async function bolimXodimlari(bolimId) {
  const { rows } = await db.query(
    `SELECT u.id, u.familiya, u.ism, u.ochestva, xb.lavozim,
            string_agg(DISTINCT q.hafta_kuni::text, ',' ORDER BY q.hafta_kuni::text) AS kunlar
       FROM qabul_vaqti q JOIN users u ON u.id = q.xodim_id AND u.status
       JOIN xodim_bolim xb ON xb.user_id = u.id AND xb.bolim_id = q.bolim_id
      WHERE q.bolim_id = $1 AND q.status GROUP BY u.id, xb.lavozim ORDER BY u.familiya`, [bolimId]);
  return rows.map((x) => ({ ...x, kunlar: x.kunlar.split(',').map(Number) }));
}

module.exports = { bookableBolimlar, bolimXodimlari };
