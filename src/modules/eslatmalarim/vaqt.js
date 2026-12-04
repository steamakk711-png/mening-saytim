// Foydalanuvchi kiritgan sana/vaqtni (Toshkent vaqti) tahlil qilish
const { today, addDays, isYmd } = require('../../lib/time');

const pad = (n) => String(n).padStart(2, '0');
const validHM = (h, m) => Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h < 24 && m >= 0 && m < 60;
const validDate = (y, mo, d) => {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
};

/**
 * "ertaga 09:00", "bugun 18:30", "25.11 14:30", "25.11.2026 14:30" -> { sana: 'YYYY-MM-DD', soat: 'HH:MM' } yoki null.
 * Yil ko'rsatilmasa va sana o'tib ketgan bo'lsa — keyingi yil.
 */
function parseVaqt(text) {
  const t = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  let m = t.match(/^(bugun|ertaga|indinga)\s+(\d{1,2})[:.](\d{2})$/);
  if (m) {
    const h = Number(m[2]); const mi = Number(m[3]);
    if (!validHM(h, mi)) return null;
    return { sana: addDays(today(), { bugun: 0, ertaga: 1, indinga: 2 }[m[1]]), soat: `${pad(h)}:${pad(mi)}` };
  }
  m = t.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const d = Number(m[1]); const mo = Number(m[2]); const h = Number(m[4]); const mi = Number(m[5]);
  let y = m[3] ? Number(m[3]) : Number(today().slice(0, 4));
  if (!validHM(h, mi) || !validDate(y, mo, d)) return null;
  let sana = `${y}-${pad(mo)}-${pad(d)}`;
  if (!m[3] && sana < today()) { y += 1; if (!validDate(y, mo, d)) return null; sana = `${y}-${pad(mo)}-${pad(d)}`; }
  return isYmd(sana) ? { sana, soat: `${pad(h)}:${pad(mi)}` } : null;
}

module.exports = { parseVaqt };
