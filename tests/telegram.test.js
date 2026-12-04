// Telegram bot: login, navbat olish, xodim amallari, outbox, RBAC (Telegram API soxta — tarmoq kerak emas)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const { pool, createApp, resetDb, login, request } = require('./helpers');
const { today, addDays, isoDow } = require('../src/lib/time');
const qabul = require('../src/modules/qabul/service');
const { bandQilish } = require('../src/modules/navbat/booking');
const { saveSettings, resetSettingsCache } = require('../src/lib/settings');
const { createBot, BTN } = require('../src/modules/telegram/bot');
const { processOutbox } = require('../src/modules/telegram/outbox');
const { createApi, TgError } = require('../src/modules/telegram/api');
const { notify } = require('../src/modules/navbat/notify');

let app; let admin; let B; let MT; let HASH; let QV; let SANA; let X; let Y; let bot; let api; let seq = 0; let uid = 0;
const silent = { error: () => {}, log: () => {} };

function mockApi() {
  const calls = [];
  let mid = 1000;
  const fail = [];
  return {
    calls, fail,
    async call(method, params = {}) {
      calls.push({ method, params });
      const i = fail.findIndex((f) => f.method === method && (!f.chat || f.chat === params.chat_id));
      if (i >= 0) { const f = fail[i]; if (!f.keep) fail.splice(i, 1); throw f.err; }
      if (method === 'sendMessage') return { message_id: ++mid };
      return true;
    },
  };
}
const tgErr = (code, description, retryAfter) => new TgError('x', { error_code: code, description, parameters: retryAfter ? { retry_after: retryAfter } : undefined }, code);

const nextDow = (dow, min = 3) => { let d = addDays(today(), min); while (isoDow(d) !== dow) d = addDays(d, 1); return d; };
const say = (chat, text, type = 'private') => bot.handleUpdate({ update_id: ++uid, message: { message_id: ++uid, chat: { id: chat, type }, from: { id: chat, username: `u${chat}` }, text } });
const press = (chat, data, mid = 55) => bot.handleUpdate({ update_id: ++uid, callback_query: { id: `cb${++uid}`, from: { id: chat }, message: { message_id: mid, chat: { id: chat, type: 'private' } }, data } });
const out = (chat) => api.calls.filter((c) => ['sendMessage', 'editMessageText'].includes(c.method) && c.params.chat_id === chat);
const lastText = (chat) => out(chat).at(-1)?.params.text || '';
const allText = (chat) => out(chat).map((c) => c.params.text).join('\n---\n');
const lastKb = (chat) => out(chat).at(-1)?.params.reply_markup;
const dataOf = (chat) => (lastKb(chat)?.inline_keyboard || []).flat().map((b) => b.callback_data);
const reset = () => { api.calls.length = 0; api.fail.length = 0; };

async function newUser(prefix, role = 'student', extra = {}) {
  const l = `${prefix}${++seq}`;
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (login, familiya, ism, role, parol, parol_almashtirish, status) VALUES ($1, 'Test', $1, $2, $3, $4, $5) RETURNING id`,
    [l, role, HASH, extra.almashtirish || false, extra.status !== false]);
  if (role === 'student') await pool.query("INSERT INTO student_info (user_id, guruh, kurs) VALUES ($1, 'AT-22-02', 2)", [u.id]);
  else await pool.query('INSERT INTO xodim_bolim (user_id, bolim_id, asosiy) VALUES ($1, $2, TRUE)', [u.id, B]);
  return { id: u.id, login: l, role };
}
async function connect(chat, user, parol = 'parol123') {
  await say(chat, '/start'); await say(chat, user.login || user); await say(chat, parol);
  const { rows } = await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = $1', [chat]);
  assert.equal(rows.length, 1, `ulanmadi: ${lastText(chat)}`);
}
const linkedChat = async (id) => (await pool.query('SELECT chat_id FROM tg_ulanish WHERE user_id = $1', [id])).rows[0]?.chat_id;
let slot = 10;
const book = async (sid) => bandQilish({ studentId: sid, qabulVaqtiId: QV, sana: SANA, navbatRaqami: ++slot, murojaatTuriId: MT });

before(async () => {
  await resetDb();
  app = createApp();
  HASH = await bcrypt.hash('parol123', 4);
  admin = (await pool.query("SELECT * FROM users WHERE login = 'admin'")).rows[0];
  B = (await pool.query("SELECT id FROM bolimlar WHERE nomi = 'AT dekanati'")).rows[0].id;
  MT = (await pool.query('SELECT id FROM murojaat_turlari WHERE bolim_id = $1 LIMIT 1', [B])).rows[0].id;
  X = await newUser('tgx', 'teacher');
  Y = await newUser('tgy', 'teacher');
  QV = await qabul.createShablon(admin, { xodim_id: X.id, bolim_id: B, hafta_kuni: 2, start_time: '09:00', end_time: '12:00', slot_min: 5, max_navbat: 36 }, {});
  SANA = nextDow(2);
  api = mockApi();
  bot = createBot({ api, log: silent });
});
after(() => pool.end());

test('/start: login va parol so\'raladi; noto\'g\'ri parol rad etiladi, parol xabari o\'chiriladi', async () => {
  const s = await newUser('tgs');
  await say(2001, '/start');
  assert.match(lastText(2001), /login/i);
  await say(2001, s.login);
  assert.match(lastText(2001), /parol/i);
  await say(2001, 'noto\'g\'ri-parol');
  assert.ok(api.calls.some((c) => c.method === 'deleteMessage' && c.params.chat_id === 2001), 'parol xabari o\'chirilmadi');
  assert.match(lastText(2001), /noto'g'ri/);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 2001')).rowCount, 0);

  await connect(2001, s);
  assert.match(lastText(2001), /Xush kelibsiz/);
  const kb = lastKb(2001).keyboard.flat().map((b) => b.text);
  assert.ok(kb.includes(BTN.yangi) && kb.includes(BTN.mening));
});

test('login katta-kichik harfga sezgir emas; ulanishdan oldingi eski xabarlar Telegramga ko\'chki bo\'lmaydi', async () => {
  const s = await newUser('tgcase');
  await notify(pool, s.id, 'Eski xabar');
  await say(2002, '/start'); await say(2002, s.login.toUpperCase()); await say(2002, 'parol123');
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 2002')).rowCount, 1);
  const r = await pool.query("SELECT holat FROM bildirishnomalar WHERE user_id = $1 AND matn = 'Eski xabar'", [s.id]);
  assert.equal(r.rows[0].holat, 'otkazildi');
});

test('qo\'pol kuch: 5 ta noto\'g\'ri urinishdan keyin to\'g\'ri parol ham qabul qilinmaydi', async () => {
  const s = await newUser('tgbf');
  for (let i = 0; i < 5; i++) { await say(2003, '/start'); await say(2003, s.login); await say(2003, `xato${i}`); }
  await say(2003, '/start'); await say(2003, s.login); await say(2003, 'parol123');
  assert.match(lastText(2003), /Juda ko'p/);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 2003')).rowCount, 0);
});

test('bloklangan foydalanuvchi va vaqtinchalik parolli foydalanuvchi bot orqali kira olmaydi', async () => {
  const blocked = await newUser('tgbl', 'student', { status: false });
  await say(2004, '/start'); await say(2004, blocked.login); await say(2004, 'parol123');
  assert.match(lastText(2004), /noto'g'ri/);
  const temp = await newUser('tgtmp', 'student', { almashtirish: true });
  await say(2005, '/start'); await say(2005, temp.login); await say(2005, 'parol123');
  assert.match(lastText(2005), /almashtiring/);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id IN (2004, 2005)')).rowCount, 0);
});

test('guruh chatida bot ishlamaydi; ulanmagan foydalanuvchining tugmasi loginga yo\'naltiradi', async () => {
  reset();
  await say(2006, '/start', 'group');
  assert.match(lastText(2006), /shaxsiy chat/);
  assert.equal((await pool.query('SELECT 1 FROM tg_holat WHERE chat_id = 2006')).rowCount, 0);
  reset();
  await press(2007, 'nb:1');
  assert.match(lastText(2007), /login/i);
});

test('talaba Telegram orqali navbat oladi (5 qadam), xabarlar talabaga ham, xodimga ham keladi', async () => {
  const S = await newUser('tgbook');
  await connect(3001, S);
  await connect(3002, X);                                  // xodim ham botda
  reset();
  await say(3001, BTN.yangi);
  assert.ok(dataOf(3001).includes(`nb:${B}`));
  await press(3001, `nb:${B}`);
  assert.ok(dataOf(3001).includes(`nt:${MT}`));
  await press(3001, `nt:${MT}`);
  assert.ok(dataOf(3001).includes(`nx:${X.id}`) && dataOf(3001).includes('nx:0'));
  await press(3001, 'nx:0');
  assert.ok(dataOf(3001).includes(`nd:${SANA}`), `kunlar: ${dataOf(3001)}`);
  await press(3001, `nd:${SANA}`);
  assert.ok(dataOf(3001).includes(`ns:${QV}:1`), `slotlar: ${dataOf(3001).slice(0, 5)}`);
  await press(3001, `ns:${QV}:2`);
  assert.match(lastText(3001), /Navbat olindi/);

  const { rows: [n] } = await pool.query('SELECT * FROM navbatlar WHERE student_id = $1', [S.id]);
  assert.equal(n.status, 'tasdiqlandi');
  assert.equal(n.navbat_raqami, 2);
  assert.equal(n.sana, SANA);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM reminder_jobs WHERE bogliq_id = $1', [n.id])).rows[0].n, 2);

  reset();
  const r = await processOutbox(api);
  assert.ok(r.yuborildi >= 2);
  assert.match(allText(3001), /Navbat olindi va tasdiqlandi/);
  assert.match(allText(3002), /Yangi navbat/);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM bildirishnomalar WHERE user_id = $1 AND turi = 'navbat'", [S.id])).rows[0].n, 1);
});

test('talaba navbatini Telegramdan bekor qiladi: holat, eslatmalar, xabarlar', async () => {
  const S = await newUser('tgcan');
  await connect(3010, S); await connect(3011, X);
  const nav = await book(S.id);
  await processOutbox(api);
  reset();
  await say(3010, BTN.mening);
  assert.ok(dataOf(3010).includes(`nc:${nav.id}`));
  await press(3010, `nc:${nav.id}`);
  assert.ok(dataOf(3010).includes(`ny:${nav.id}`));
  await press(3010, `ny:${nav.id}`);
  assert.equal((await pool.query('SELECT status FROM navbatlar WHERE id = $1', [nav.id])).rows[0].status, 'bekor_qilindi');
  assert.ok((await pool.query('SELECT holat FROM reminder_jobs WHERE bogliq_id = $1', [nav.id])).rows.every((j) => j.holat === 'bekor'));
  await processOutbox(api);
  assert.match(allText(3011), /bekor qildi/);
});

test('boshqa talabaning navbatini bekor qilib bo\'lmaydi', async () => {
  const A = await newUser('tga'); const Bb = await newUser('tgb');
  await connect(3020, A); await connect(3021, Bb);
  const nav = await book(A.id);
  reset();
  await press(3021, `ny:${nav.id}`);
  assert.equal((await pool.query('SELECT status FROM navbatlar WHERE id = $1', [nav.id])).rows[0].status, 'tasdiqlandi');
  assert.match(lastText(3021), /topilmadi/);
});

test('xodim: kutilayotganlarni tasdiqlaydi, rad etadi (sabab bilan), javob yozadi — talabaga xabar boradi', async () => {
  await saveSettings({ tasdiqlash_rejimi: 'qolda' });
  try {
    const S1 = await newUser('tgq'); const S2 = await newUser('tgq');
    await connect(3030, S1); await connect(3031, S2); await connect(3032, X);
    const n1 = await book(S1.id); const n2 = await book(S2.id);
    assert.equal(n1.status, 'kutilmoqda');
    await processOutbox(api);
    assert.match(allText(3030), /tasdiqlashini kuting/);
    reset();

    await say(3032, BTN.kutilayotgan);
    assert.ok(dataOf(3032).length > 0);
    assert.match(allText(3032), /№/);
    await press(3032, `sa:${n1.id}:t`);
    assert.equal((await pool.query('SELECT status FROM navbatlar WHERE id = $1', [n1.id])).rows[0].status, 'tasdiqlandi');
    await processOutbox(api);
    assert.match(allText(3030), /tasdiqlandi/);

    reset();
    await press(3032, `sa:${n2.id}:r`);
    assert.match(lastText(3032), /sababini yozing/);
    assert.equal((await pool.query('SELECT status FROM navbatlar WHERE id = $1', [n2.id])).rows[0].status, 'kutilmoqda');
    await say(3032, 'Hujjatlar yetarli emas');
    const r2 = (await pool.query('SELECT status, javob_izoh FROM navbatlar WHERE id = $1', [n2.id])).rows[0];
    assert.equal(r2.status, 'rad_etildi');
    assert.match(r2.javob_izoh, /Hujjatlar yetarli emas/);
    await processOutbox(api);
    assert.match(allText(3031), /rad etildi.*Hujjatlar yetarli emas/s);

    reset();
    await press(3032, `sj:${n1.id}`);
    await say(3032, 'Pasportni olib keling');
    assert.equal((await pool.query('SELECT javob_izoh FROM navbatlar WHERE id = $1', [n1.id])).rows[0].javob_izoh, 'Pasportni olib keling');
    await processOutbox(api);
    assert.match(allText(3030), /Pasportni olib keling/);
  } finally {
    await pool.query("DELETE FROM sozlamalar WHERE kalit = 'tasdiqlash_rejimi'");
    resetSettingsCache();
  }
});

test('RBAC: boshqa xodim va talaba holatni o\'zgartira olmaydi; admin hammasini ko\'radi', async () => {
  await saveSettings({ tasdiqlash_rejimi: 'qolda' });
  try {
    const S = await newUser('tgr');
    await connect(3040, S); await connect(3041, Y); await connect(3042, admin.login, 'admin12345');
    const nav = await book(S.id);
    reset();
    await press(3041, `sa:${nav.id}:t`);
    assert.match(lastText(3041), /ruxsat/);
    await press(3040, `sa:${nav.id}:t`);
    assert.match(lastText(3040), /ruxsat/);
    assert.equal((await pool.query('SELECT status FROM navbatlar WHERE id = $1', [nav.id])).rows[0].status, 'kutilmoqda');

    reset();
    await say(3041, BTN.kutilayotgan);
    assert.doesNotMatch(allText(3041), /Test tgr/);
    await say(3042, BTN.kutilayotgan);
    assert.match(allText(3042), new RegExp(`№${nav.navbat_raqami}`));
    await press(3042, `sa:${nav.id}:t`);
    assert.equal((await pool.query('SELECT status FROM navbatlar WHERE id = $1', [nav.id])).rows[0].status, 'tasdiqlandi');
    await say(3042, BTN.stat);
    assert.match(lastText(3042), /Bugun/);
    reset();
    await say(3040, BTN.kutilayotgan);
    assert.match(lastText(3040), /Tushunmadim/);
  } finally {
    await pool.query("DELETE FROM sozlamalar WHERE kalit = 'tasdiqlash_rejimi'");
    resetSettingsCache();
  }
});

test('dekanat va tyutor ham botga kiradi va o\'z menyusini oladi', async () => {
  await connect(3050, 'dekan_at'); await connect(3051, 'tyutor_at');
  assert.ok(lastKb(3050).keyboard.flat().some((b) => b.text === BTN.bugun));
  assert.ok(lastKb(3051).keyboard.flat().some((b) => b.text === BTN.kutilayotgan));
  await say(3050, BTN.bugun);
  await say(3050, BTN.xabar); await say(3050, BTN.profil);
  assert.match(lastText(3050), /Login/);
});

test('/chiqish ulanishni uzadi', async () => {
  const S = await newUser('tgout');
  await connect(3060, S);
  await say(3060, '/chiqish');
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 3060')).rowCount, 0);
  await say(3060, BTN.mening);
  assert.match(lastText(3060), /login/i);
});

test('bildirishnomalar tugmasi: oxirgi xabarlarni ko\'rsatadi va o\'qilgan qiladi', async () => {
  const S = await newUser('tgn');
  await connect(3070, S);
  await notify(pool, S.id, 'Sinov xabari <b>', { sarlavha: 'Sarlavha' });
  await say(3070, BTN.xabar);
  assert.match(lastText(3070), /Sinov xabari &lt;b&gt;/);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM bildirishnomalar WHERE user_id = $1 AND NOT oqilgan', [S.id])).rows[0].n, 0);
});

test('outbox: ulanmagan foydalanuvchi o\'tkazib yuboriladi (ilovada qoladi)', async () => {
  const S = await newUser('tgob');
  await notify(pool, S.id, 'Ulanmagan uchun');
  reset();
  await processOutbox(api);
  assert.equal(out(1).length, 0);
  const r = (await pool.query('SELECT holat, oqilgan FROM bildirishnomalar WHERE user_id = $1', [S.id])).rows[0];
  assert.equal(r.holat, 'otkazildi');
  assert.equal(r.oqilgan, false);
});

test('outbox: bot bloklangan (403) bo\'lsa ulanish uziladi; 429 da kutadi; boshqa xatoda qayta uriniladi', async () => {
  const S = await newUser('tgerr');
  await connect(3080, S);
  reset();
  await notify(pool, S.id, 'bloklangan');
  api.fail.push({ method: 'sendMessage', chat: 3080, err: tgErr(403, 'Forbidden: bot was blocked by the user') });
  await processOutbox(api);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 3080')).rowCount, 0);
  assert.equal((await pool.query('SELECT holat FROM bildirishnomalar WHERE user_id = $1', [S.id])).rows[0].holat, 'otkazildi');

  const S2 = await newUser('tgerr2');
  await connect(3081, S2);
  await notify(pool, S2.id, 'tezlik');
  api.fail.push({ method: 'sendMessage', chat: 3081, err: tgErr(429, 'Too Many Requests', 30) });
  const r = await processOutbox(api);
  assert.equal(r.kutish, 1);
  let row = (await pool.query('SELECT holat, keyingi_urinish > now() AS kelajak FROM bildirishnomalar WHERE user_id = $1', [S2.id])).rows[0];
  assert.equal(row.holat, 'kutmoqda'); assert.equal(row.kelajak, true);

  const S3 = await newUser('tgerr3');
  await connect(3082, S3);
  await notify(pool, S3.id, 'tarmoq');
  api.fail.push({ method: 'sendMessage', chat: 3082, err: tgErr(500, 'Internal') });
  const r3 = await processOutbox(api);
  assert.equal(r3.xato, 1);
  row = (await pool.query('SELECT holat, urinishlar, xato FROM bildirishnomalar WHERE user_id = $1', [S3.id])).rows[0];
  assert.equal(row.holat, 'kutmoqda'); assert.equal(row.urinishlar, 1); assert.match(row.xato, /Internal/);
});

test('outbox: bitta xabar xato bersa boshqalar yuboriladi; takror yuborilmaydi', async () => {
  const A = await newUser('tgm1'); const Bb = await newUser('tgm2');
  await connect(3090, A); await connect(3091, Bb);
  reset();
  await notify(pool, A.id, 'A uchun'); await notify(pool, Bb.id, 'B uchun');
  api.fail.push({ method: 'sendMessage', chat: 3090, err: tgErr(500, 'vaqtincha') });
  await processOutbox(api);
  assert.match(allText(3091), /B uchun/);
  reset();
  await processOutbox(api);
  assert.equal(out(3091).length, 0);
});

test('parallel outbox ishchilari bitta xabarni ikki marta yubormaydi', async () => {
  const S = await newUser('tgpar');
  await connect(3095, S);
  reset();
  await notify(pool, S.id, 'bir marta');
  await Promise.all([processOutbox(api), processOutbox(api), processOutbox(api)]);
  assert.equal(out(3095).filter((c) => /bir marta/.test(c.params.text)).length, 1);
});

test('veb profil: Telegram holati ko\'rinadi, uzish ishlaydi; parol o\'zgarsa ulanish uziladi', async () => {
  const web = await login(app, 'talaba1');
  let page = await web.get('/profil');
  assert.match(page.text, /Ulanmagan/);
  await connect(3100, 'talaba1');
  page = await web.get('/profil');
  assert.match(page.text, /Ulangan/);
  const r = await web.form('/profil/telegram/uzish');
  assert.equal(r.status, 302);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 3100')).rowCount, 0);

  await connect(3101, 'talaba2');
  const w2 = await login(app, 'talaba2');
  const p = await w2.form('/profil/parol', { eski: 'parol123', yangi: 'YangiParol99', yangi2: 'YangiParol99' });
  assert.equal(p.status, 302);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 3101')).rowCount, 0);
});

test('veb orqali bloklangan foydalanuvchining Telegram ulanishi uziladi', async () => {
  const S = await newUser('tgblk');
  await connect(3110, S);
  const adm = await login(app, 'admin', 'admin12345');
  const r = await adm.form(`/admin/users/${S.id}/status`, {});
  assert.equal(r.status, 302);
  assert.equal((await pool.query('SELECT status FROM users WHERE id = $1', [S.id])).rows[0].status, false);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 3110')).rowCount, 0);
});

test('cron: /internal/cron/telegram maxfiy kalitsiz ishlamaydi', async () => {
  assert.equal((await request(app).post('/internal/cron/telegram')).status, 401);
  const r = await request(app).post('/internal/cron/telegram').set('X-Cron-Secret', 'test-cron');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});

test('API klienti: muvaffaqiyat, xato kodi, retry_after; token xato matniga tushmaydi', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ url: req.url, body: JSON.parse(body || '{}') });
      res.setHeader('Content-Type', 'application/json');
      if (req.url.endsWith('/sendMessage')) { res.statusCode = 429; return res.end(JSON.stringify({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } })); }
      return res.end(JSON.stringify({ ok: true, result: { id: 1, username: 'testbot' } }));
    });
  });
  await new Promise((r) => { srv.listen(0, '127.0.0.1', r); });
  const real = createApi({ token: '123:SECRET', baseUrl: `http://127.0.0.1:${srv.address().port}` });
  try {
    assert.equal((await real.call('getMe')).username, 'testbot');
    assert.equal(seen[0].url, '/bot123:SECRET/getMe');
    await assert.rejects(real.call('sendMessage', { chat_id: 1, text: 'x' }), (e) => {
      assert.equal(e.code, 429); assert.equal(e.retryAfter, 7); assert.doesNotMatch(e.message, /SECRET/); return true;
    });
    const dead = createApi({ token: '123:SECRET', baseUrl: 'http://127.0.0.1:1' });
    await assert.rejects(dead.call('getMe'), (e) => { assert.doesNotMatch(e.message, /SECRET/); return true; });
  } finally {
    srv.close();
  }
});

test('tg ulanishi: bitta foydalanuvchi — bitta chat (yangi chatdan kirsa eskisi uziladi)', async () => {
  const S = await newUser('tgone');
  await connect(3120, S); await connect(3121, S);
  assert.equal(await linkedChat(S.id), 3121);
  assert.equal((await pool.query('SELECT 1 FROM tg_ulanish WHERE chat_id = 3120')).rowCount, 0);
});
