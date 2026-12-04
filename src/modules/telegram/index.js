// Bot hayot tsikli: long polling (bitta instansda) + outbox ishchisi.
// Polling faqat bitta instansda ishlashi uchun PostgreSQL advisory lock ishlatiladi
// (Render'da yangi deploy paytida eski va yangi instans bir lahza birga ishlaydi).
const env = require('../../config/env');
const { pool } = require('../../db/pool');
const { createApi } = require('./api');
const { createBot } = require('./bot');
const { processOutbox } = require('./outbox');

const LOCK_ID = 727002;
let api = null;
let info = null;
let stopped = true;
let outboxTimer = null;
let leaderClient = null;

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const getApi = () => api;
const botUsername = () => info?.username || null;

async function becomeLeader() {
  if (leaderClient) return true;
  const c = await pool.connect();
  try {
    const { rows: [r] } = await c.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_ID]);
    if (!r.ok) { c.release(); return false; }
  } catch (e) { c.release(); throw e; }
  c.on('error', () => { leaderClient = null; });
  leaderClient = c;
  return true;
}

async function pollLoop(bot) {
  let offset = 0;
  let pauza = 3000;
  while (!stopped) {
    try {
      if (!(await becomeLeader())) { await sleep(15_000); continue; }
      const updates = await api.call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { timeoutMs: 40_000 });
      pauza = 3000;
      for (const u of updates) {
        offset = u.update_id + 1;
        await bot.handleUpdate(u);
      }
    } catch (e) {
      if (stopped) break;
      console.error('telegram polling xatosi:', e.message);
      await sleep(pauza);
      pauza = Math.min(pauza * 2, 30_000);
    }
  }
}

async function start() {
  if (!env.TELEGRAM_BOT_TOKEN) return false;
  api = createApi({ token: env.TELEGRAM_BOT_TOKEN, baseUrl: env.TELEGRAM_API_URL });
  stopped = false;
  try {
    info = await api.call('getMe');
    await api.call('setMyCommands', { commands: [
      { command: 'start', description: 'Boshlash / kirish' }, { command: 'menu', description: 'Asosiy menyu' },
      { command: 'bekor', description: 'Joriy amalni to\'xtatish' }, { command: 'chiqish', description: 'Tizimdan chiqish' },
    ] });
    if (env.TELEGRAM_POLLING) await api.call('deleteWebhook', { drop_pending_updates: false });
  } catch (e) {
    console.error('Telegram sozlanmadi (token yoki tarmoqni tekshiring):', e.message);
  }
  outboxTimer = setInterval(() => {
    processOutbox(api).catch((e) => console.error('telegram outbox xatosi:', e.message));
  }, 3000);
  if (env.TELEGRAM_POLLING) pollLoop(createBot({ api })).catch((e) => console.error('telegram polling to\'xtadi:', e.message));
  console.log(`Telegram bot ishga tushdi${info ? ` (@${info.username})` : ''}${env.TELEGRAM_POLLING ? '' : ' — polling o\'chirilgan'}`);
  return true;
}

async function stop() {
  stopped = true;
  if (outboxTimer) { clearInterval(outboxTimer); outboxTimer = null; }
  if (leaderClient) {
    const c = leaderClient;
    leaderClient = null;
    await c.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    c.release();
  }
}

module.exports = { start, stop, getApi, botUsername };
