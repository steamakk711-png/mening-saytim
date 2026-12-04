// Outbox ishchisi: bildirishnomalar jadvalidagi holat='kutmoqda' qatorlarni Telegramga yuboradi.
//  - Telegram ulanmagan / bloklangan / eskirgan -> 'otkazildi' (ilovada baribir ko'rinadi)
//  - vaqtincha xato -> qayta urinish (n² daqiqa, 5 martagacha, keyin 'xato')
//  - 429 -> Telegram aytgan muddatcha kutadi
//  - foydalanuvchi botni bloklagan (403) -> ulanish uziladi (qayta login kerak)
const db = require('../../db/pool');
const env = require('../../config/env');

const MAX_URINISH = 5;
const MAX_YOSH_MS = 2 * 24 * 3600 * 1000;

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function format(r) {
  const havola = r.havola && /^https:\/\//.test(env.APP_URL) ? `\n${env.APP_URL.replace(/\/$/, '')}${r.havola}` : '';
  return `${r.sarlavha ? `<b>${esc(r.sarlavha)}</b>\n` : ''}${esc(r.matn)}${havola ? esc(havola) : ''}`;
}

/** Zarur/majburiy eslatmalarga tasdiqlash tugmasi (bosilsa takrorlash to'xtaydi) */
function markup(r) {
  if (!r.eslatma_id || !['eslatma_zarur', 'eslatma_majburiy'].includes(r.turi)) return {};
  const text = r.turi === 'eslatma_majburiy' ? '✅ Tushundim' : '👍 Ko\'rdim';
  return { reply_markup: { inline_keyboard: [[{ text, callback_data: `ek:${r.eslatma_id}` }]] } };
}

async function processOutbox(api, { limit = 50 } = {}) {
  const stats = { yuborildi: 0, otkazildi: 0, xato: 0, kutish: 0 };
  for (let i = 0; i < limit; i++) {
    let toxtash = false;
    const out = await db.tx(async (c) => {
      const { rows: [r] } = await c.query(
        `SELECT b.id, b.user_id, b.matn, b.sarlavha, b.havola, b.turi, b.eslatma_id, b.urinishlar, b.created_at, t.chat_id, u.status AS faol
           FROM bildirishnomalar b
           JOIN users u ON u.id = b.user_id
           LEFT JOIN tg_ulanish t ON t.user_id = b.user_id
          WHERE b.holat = 'kutmoqda' AND b.keyingi_urinish <= now()
          ORDER BY b.id LIMIT 1 FOR UPDATE OF b SKIP LOCKED`);
      if (!r) return null;
      const skip = async (sabab) => {
        await c.query("UPDATE bildirishnomalar SET holat = 'otkazildi', xato = $2 WHERE id = $1", [r.id, String(sabab).slice(0, 300)]);
        return 'otkazildi';
      };
      if (!r.chat_id) return skip('Telegram ulanmagan');
      if (!r.faol) return skip('Foydalanuvchi bloklangan');
      if (Date.now() - new Date(r.created_at).getTime() > MAX_YOSH_MS) return skip('Eskirgan');
      try {
        await api.call('sendMessage', { chat_id: r.chat_id, text: format(r), parse_mode: 'HTML', disable_web_page_preview: true, ...markup(r) });
        await c.query("UPDATE bildirishnomalar SET holat = 'yuborildi', yuborilgan = now(), urinishlar = urinishlar + 1, xato = NULL WHERE id = $1", [r.id]);
        return 'yuborildi';
      } catch (e) {
        if (e.code === 403 || (e.code === 400 && /chat not found/i.test(e.message))) {
          await c.query('DELETE FROM tg_ulanish WHERE chat_id = $1', [r.chat_id]);
          return skip(`Telegram: ${e.message}`);
        }
        if (e.code === 429) {
          await c.query('UPDATE bildirishnomalar SET keyingi_urinish = now() + make_interval(secs => $2) WHERE id = $1', [r.id, (e.retryAfter || 5) + 1]);
          toxtash = true;
          return 'kutish';
        }
        const n = r.urinishlar + 1;
        await c.query(
          `UPDATE bildirishnomalar SET urinishlar = $2, xato = $3, holat = $4, keyingi_urinish = now() + make_interval(mins => $5) WHERE id = $1`,
          [r.id, n, String(e.message).slice(0, 300), n >= MAX_URINISH ? 'xato' : 'kutmoqda', n * n]);
        return 'xato';
      }
    });
    if (!out) break;
    stats[out]++;
    if (toxtash) break;
  }
  return stats;
}

module.exports = { processOutbox, format };
