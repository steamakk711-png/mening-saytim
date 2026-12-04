// Foydalanuvchining shaxsiy bildirishnomalari. Barcha so'rovlar user_id bilan cheklangan:
// foydalanuvchi faqat o'zinikini ko'radi va o'zinikini o'qilgan qiladi (admin ham).
const db = require('../../db/pool');
const { fmtDateTime } = require('../../lib/time');

const PAGE = 20;

async function list(userId, { page = 1, faqatOqilmagan = false } = {}) {
  const { rows } = await db.query(
    `SELECT b.id, b.sarlavha, b.matn, b.turi, b.oqilgan, b.havola, b.created_at, b.eslatma_id,
            (SELECT q.tasdiqlangan IS NOT NULL FROM eslatma_xabar_qabul q WHERE q.eslatma_id = b.eslatma_id AND q.user_id = b.user_id) AS tasdiqlangan
       FROM bildirishnomalar b
      WHERE b.user_id = $1 AND ($2::boolean = FALSE OR NOT b.oqilgan)
      ORDER BY b.created_at DESC, b.id DESC
      LIMIT ${PAGE + 1} OFFSET ${(page - 1) * PAGE}`, [userId, faqatOqilmagan]);
  const hasNext = rows.length > PAGE;
  const items = rows.slice(0, PAGE).map((r) => ({ ...r, qachon: fmtDateTime(r.created_at) }));
  return { items, hasNext };
}

async function unreadCount(userId) {
  const { rows: [r] } = await db.query('SELECT count(*)::int AS n FROM bildirishnomalar WHERE user_id = $1 AND NOT oqilgan', [userId]);
  return r.n;
}

async function markRead(userId, id) {
  const { rowCount } = await db.query(
    'UPDATE bildirishnomalar SET oqilgan = TRUE, oqilgan_vaqt = now() WHERE id = $1 AND user_id = $2 AND NOT oqilgan', [id, userId]);
  return rowCount;
}

async function markAllRead(userId) {
  const { rowCount } = await db.query(
    'UPDATE bildirishnomalar SET oqilgan = TRUE, oqilgan_vaqt = now() WHERE user_id = $1 AND NOT oqilgan', [userId]);
  return rowCount;
}

module.exports = { list, unreadCount, markRead, markAllRead, PAGE };
