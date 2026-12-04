// Telegram bot: login+parol bilan kirish, rolga mos menyu.
//  - Talaba: navbat olish (5 qadam), mening navbatlarim, bekor qilish, bildirishnomalar.
//  - Xodim/dekanat/tyutor/admin: bugungi va kutilayotgan navbatlar, holatni o'zgartirish (tasdiqlash, qabul qilindi,
//    kelmadi, rad etish, bekor qilish), talabaga javob, statistika (admin).
// Barcha biznes-qoidalar va ruxsatlar veb bilan bir xil: bandQilish, cancelByStudent, changeStatus, setJavob, daySlots.
const bcrypt = require('bcryptjs');
const db = require('../../db/pool');
const { audit } = require('../../lib/audit');
const { userScope } = require('../../lib/scope');
const { today, isYmd, isoDow, fmtDate, fmtDateTime, KUN_QISQA } = require('../../lib/time');
const { LABELS } = require('../../lib/hbs');
const { AppError, forbidden } = require('../../lib/http');
const { navbatAccess } = require('../../middleware/rbac');
const { availability, daySlots } = require('../navbat/slots');
const { bandQilish } = require('../navbat/booking');
const { bookableBolimlar, bolimXodimlari } = require('../navbat/bolimlar');
const st = require('../navbat/status');
const eslatmalar = require('../eslatmalarim/service');
const { parseVaqt } = require('../eslatmalarim/vaqt');

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);
const LOGIN_OYNA_DAQ = 15;
const MAX_XATO_CHAT = 5;       // bitta chatdan 15 daqiqada
const MAX_XATO_LOGIN = 10;     // bitta loginga 15 daqiqada (turli chatlardan)
const MAX_TUGMA = 80;          // inline tugmalar chegarasi (Telegram: 100)

const BTN = {
  yangi: '📝 Navbat olish', mening: '📋 Mening navbatlarim',
  bugun: '📅 Bugungi navbatlar', kutilayotgan: '⏳ Kutilayotganlar', stat: '📊 Statistika',
  xabar: '🔔 Bildirishnomalar', eslatma: '⏰ Eslatmalarim', profil: '👤 Profil', chiqish: '🚪 Chiqish',
};
const TO = { t: 'tasdiqlandi', q: 'qabul_qilindi', k: 'kelmadi', r: 'rad_etildi', b: 'bekor_qilindi' };
const TO_LABEL = { t: '✅ Tasdiqlash', q: '🟢 Qabul qilindi', k: '⚪ Kelmadi', r: '❌ Rad etish', b: '🚫 Bekor qilish' };

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const fio = (u) => [u.familiya, u.ism, u.ochestva].filter(Boolean).join(' ');
const qisqa = (u) => `${u.familiya} ${(u.ism || '')[0] || ''}.`;

function menuFor(role) {
  if (role === 'student') return [[BTN.yangi, BTN.mening], [BTN.eslatma, BTN.xabar], [BTN.profil, BTN.chiqish]];
  if (role === 'admin') return [[BTN.bugun, BTN.kutilayotgan], [BTN.stat, BTN.eslatma], [BTN.xabar, BTN.profil], [BTN.chiqish]];
  return [[BTN.bugun, BTN.kutilayotgan], [BTN.eslatma, BTN.xabar], [BTN.profil, BTN.chiqish]];
}
const menuKb = (role) => ({ keyboard: menuFor(role).map((r) => r.map((text) => ({ text }))), resize_keyboard: true, is_persistent: true });
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const cb = (text, data) => ({ text, callback_data: data });

function createBot({ api, log = console }) {
  // ---- Past darajali yordamchilar -----------------------------------------
  const send = (chatId, text, extra = {}) =>
    api.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

  async function edit(chatId, messageId, text, extra = {}) {
    if (!messageId) return send(chatId, text, extra);
    try {
      return await api.call('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
    } catch (e) {
      if (/not modified/i.test(e.message)) return null;
      return send(chatId, text, extra);                      // xabar eskirgan/o'chirilgan bo'lsa — yangisini yuboramiz
    }
  }
  const quiet = (p) => p.catch(() => {});
  const answer = (id, text) => quiet(api.call('answerCallbackQuery', { callback_query_id: id, ...(text ? { text, show_alert: false } : {}) }));

  async function getState(chatId) {
    const { rows: [r] } = await db.query('SELECT holat, data FROM tg_holat WHERE chat_id = $1', [chatId]);
    return r || { holat: 'bosh', data: {} };
  }
  async function setState(chatId, holat, data = {}) {
    await db.query(
      `INSERT INTO tg_holat (chat_id, holat, data) VALUES ($1, $2, $3)
       ON CONFLICT (chat_id) DO UPDATE SET holat = EXCLUDED.holat, data = EXCLUDED.data, updated_at = now()`,
      [chatId, holat, JSON.stringify(data)]);
  }

  async function linkedUser(chatId) {
    const { rows: [u] } = await db.query(
      `SELECT u.id, u.ism, u.familiya, u.ochestva, u.login, u.role, u.phone, u.status, u.parol_almashtirish
         FROM tg_ulanish t JOIN users u ON u.id = t.user_id WHERE t.chat_id = $1`, [chatId]);
    return u || null;
  }

  // ---- Kirish (login + parol) -----------------------------------------------
  async function askLogin(chatId) {
    await setState(chatId, 'login');
    await send(chatId,
      'Assalomu alaykum! 👋 <b>Dekanat navbat</b> botiga xush kelibsiz.\n\nTizimga kirish uchun saytdagi <b>loginingizni</b> yozing:',
      { reply_markup: { remove_keyboard: true } });
  }

  async function tooManyAttempts(chatId, login) {
    const { rows: [a] } = await db.query(
      `SELECT count(*) FILTER (WHERE chat_id = $1)::int AS chat, count(*) FILTER (WHERE lower(login) = lower($2))::int AS login
         FROM tg_login_urinish WHERE created_at > now() - make_interval(mins => $3)`, [chatId, login, LOGIN_OYNA_DAQ]);
    return a.chat >= MAX_XATO_CHAT || a.login >= MAX_XATO_LOGIN;
  }

  async function onPassword(chatId, msg, state) {
    const login = String(state.data.login || '');
    const parol = String(msg.text || '').slice(0, 200);
    quiet(api.call('deleteMessage', { chat_id: chatId, message_id: msg.message_id }));   // parol chatda qolmasin

    if (await tooManyAttempts(chatId, login)) {
      await setState(chatId, 'bosh');
      return send(chatId, `Juda ko'p noto'g'ri urinish. ${LOGIN_OYNA_DAQ} daqiqadan keyin /start orqali qayta urinib ko'ring.`);
    }
    const { rows: [u] } = await db.query('SELECT id, parol, status, parol_almashtirish FROM users WHERE lower(login) = lower($1)', [login]);
    const ok = await bcrypt.compare(parol, u ? u.parol : DUMMY_HASH);      // vaqt bir xil (K-17)
    if (!u || !ok || !u.status) {
      await db.query('INSERT INTO tg_login_urinish (chat_id, login) VALUES ($1, $2)', [chatId, login.slice(0, 100)]);
      await audit({ userId: u?.id ?? null, amal: 'login.fail', yangi: { login, kanal: 'telegram' } });
      await setState(chatId, 'bosh');
      return send(chatId, '❌ Login yoki parol noto\'g\'ri. Qayta urinish uchun /start ni bosing.');
    }
    if (u.parol_almashtirish) {
      await setState(chatId, 'bosh');
      return send(chatId, '⚠️ Sizda vaqtinchalik parol. Avval saytga kirib parolni almashtiring, keyin botga /start orqali kiring.');
    }

    await db.tx(async (c) => {
      await c.query('DELETE FROM tg_ulanish WHERE user_id = $1 OR chat_id = $2', [u.id, chatId]);
      await c.query('INSERT INTO tg_ulanish (chat_id, user_id, tg_username) VALUES ($1, $2, $3)', [chatId, u.id, msg.from?.username || null]);
      // Ulanishdan oldingi eski xabarlar Telegramga ko'chki bo'lib kelmasin
      await c.query("UPDATE bildirishnomalar SET holat = 'otkazildi', xato = 'Ulanishdan oldin' WHERE user_id = $1 AND holat = 'kutmoqda'", [u.id]);
      await c.query('DELETE FROM tg_login_urinish WHERE chat_id = $1', [chatId]);
      await audit({ client: c, userId: u.id, amal: 'tg.login', obyekt: 'users', obyektId: u.id });
    });
    await setState(chatId, 'bosh');
    const me = await linkedUser(chatId);
    await send(chatId, `✅ Xush kelibsiz, <b>${esc(fio(me))}</b>!\nRol: ${esc(LABELS.ROLLAR[me.role] || me.role)}\n\nNavbat holati o'zgarganda va eslatmalar shu yerga keladi.`,
      { reply_markup: menuKb(me.role) });
  }

  async function logout(chatId, user) {
    await db.query('DELETE FROM tg_ulanish WHERE chat_id = $1', [chatId]);
    await setState(chatId, 'bosh');
    if (user) await audit({ userId: user.id, amal: 'tg.logout', obyekt: 'users', obyektId: user.id });
    await send(chatId, 'Tizimdan chiqdingiz. Qayta kirish uchun /start ni bosing.', { reply_markup: { remove_keyboard: true } });
  }

  // ---- Navbat kartochkalari ---------------------------------------------------------
  const CARD_SQL = `
    SELECT n.id, n.student_id, n.sana, n.boshlanish, n.tugash, n.navbat_raqami, n.status, n.mavzu, n.javob_izoh,
           q.xodim_id, q.bolim_id, q.start_time, q.end_time,
           s.familiya, s.ism, si.guruh, mt.nomi AS murojaat,
           b.nomi AS bolim, b.xona, x.familiya AS x_familiya, x.ism AS x_ism
      FROM navbatlar n
      JOIN qabul_vaqti q ON q.id = n.qabul_vaqti_id
      JOIN bolimlar b    ON b.id = q.bolim_id
      JOIN users s       ON s.id = n.student_id
      JOIN users x       ON x.id = q.xodim_id
      LEFT JOIN student_info si ON si.user_id = s.id
      LEFT JOIN murojaat_turlari mt ON mt.id = n.murojaat_turi_id`;

  function cardText(n, forStaff) {
    const vaqt = n.boshlanish ? `${n.boshlanish}–${n.tugash}` : `qabul ${n.start_time}–${n.end_time}`;
    const lines = [
      `🎫 <b>№${n.navbat_raqami}</b> · ${fmtDate(n.sana)} (${KUN_QISQA[isoDow(n.sana)]}) ${esc(vaqt)}`,
      `Holat: <b>${esc(LABELS.HOLATLAR[n.status] || n.status)}</b>`,
      `Bo'lim: ${esc(n.bolim)}${n.xona ? `, ${esc(n.xona)}-xona` : ''}`,
    ];
    if (forStaff) lines.push(`Talaba: ${esc(fio(n))}${n.guruh ? ` (${esc(n.guruh)})` : ''}`);
    else lines.push(`Xodim: ${esc(qisqa({ familiya: n.x_familiya, ism: n.x_ism }))}`);
    if (n.murojaat) lines.push(`Murojaat: ${esc(n.murojaat)}`);
    if (n.mavzu) lines.push(`Mavzu: ${esc(n.mavzu)}`);
    if (n.javob_izoh) lines.push(`💬 ${esc(n.javob_izoh)}`);
    return lines.join('\n');
  }

  /** Xodim tugmalari — vebdagi actionsFor bilan bir xil shartlar */
  function staffButtons(n) {
    const next = st.TRANSITIONS[n.status] || [];
    const bugun = today();
    const row = [];
    if (next.includes('tasdiqlandi') && n.sana >= bugun) row.push(cb(TO_LABEL.t, `sa:${n.id}:t`));
    if (next.includes('qabul_qilindi') && n.sana <= bugun) row.push(cb(TO_LABEL.q, `sa:${n.id}:q`));
    if (next.includes('kelmadi') && st.started(n)) row.push(cb(TO_LABEL.k, `sa:${n.id}:k`));
    if (next.includes('rad_etildi')) row.push(cb(TO_LABEL.r, `sa:${n.id}:r`));
    if (next.includes('bekor_qilindi')) row.push(cb(TO_LABEL.b, `sa:${n.id}:b`));
    const rows = chunk(row, 2);
    rows.push([cb('💬 Javob yozish', `sj:${n.id}`)]);
    return { inline_keyboard: rows };
  }
  function studentButtons(n) {
    const faol = ['kutilmoqda', 'tasdiqlandi'].includes(n.status) && n.sana >= today();
    return faol ? { inline_keyboard: [[cb('❌ Bekor qilish', `nc:${n.id}`)]] } : undefined;
  }

  async function loadCard(id) {
    const { rows: [n] } = await db.query(`${CARD_SQL} WHERE n.id = $1`, [id]);
    return n || null;
  }

  async function visibility(user, p) {
    if (user.role === 'admin') return 'TRUE';
    p.push(user.id);
    if (user.role === 'dekanat') {
      p.push((await userScope(user, {})).bolimIds);
      return `(q.xodim_id = $${p.length - 1} OR q.bolim_id = ANY($${p.length}::bigint[]))`;
    }
    return `q.xodim_id = $${p.length}`;
  }

  // ---- Ro'yxatlar ------------------------------------------------------------------------
  async function showStaffList(chatId, user, kind) {
    const p = [today()];
    const vis = await visibility(user, p);
    const cond = kind === 'bugun' ? "n.sana = $1 AND n.status <> 'bekor_qilindi'" : "n.sana >= $1 AND n.status = 'kutilmoqda'";
    const { rows } = await db.query(
      `${CARD_SQL} WHERE ${cond} AND ${vis} ORDER BY n.sana, q.start_time, n.navbat_raqami LIMIT 11`, p);
    if (!rows.length) {
      return send(chatId, kind === 'bugun' ? 'Bugun uchun navbatlar yo\'q.' : 'Tasdiqlash kutayotgan navbatlar yo\'q. 👍');
    }
    await send(chatId, kind === 'bugun' ? `📅 <b>Bugungi navbatlar</b> (${fmtDate(today())})` : '⏳ <b>Tasdiqlash kutayotgan navbatlar</b>');
    for (const n of rows.slice(0, 10)) await send(chatId, cardText(n, true), { reply_markup: staffButtons(n) });
    if (rows.length > 10) await send(chatId, 'Yana navbatlar bor — to\'liq ro\'yxat saytda: /xodim/navbatlar');
  }

  async function showStat(chatId) {
    const { rows } = await db.query(
      `SELECT n.status, count(*)::int AS n FROM navbatlar n WHERE n.sana = $1 GROUP BY n.status`, [today()]);
    const m = Object.fromEntries(rows.map((r) => [r.status, r.n]));
    const { rows: [k] } = await db.query("SELECT count(*)::int AS n FROM navbatlar WHERE sana >= $1 AND status = 'kutilmoqda'", [today()]);
    const jami = rows.reduce((a, r) => a + r.n, 0);
    await send(chatId,
      `📊 <b>Bugun (${fmtDate(today())})</b>\nJami: ${jami}\nTasdiqlangan: ${m.tasdiqlandi || 0}\nKutilmoqda: ${m.kutilmoqda || 0}\n` +
      `Qabul qilindi: ${m.qabul_qilindi || 0}\nKelmadi: ${m.kelmadi || 0}\nBekor/rad: ${(m.bekor_qilindi || 0) + (m.rad_etildi || 0)}\n\n` +
      `Tasdiq kutayotgan (kelgusi): ${k.n}`);
  }

  async function showMyNavbatlar(chatId, user) {
    const { rows } = await db.query(
      `${CARD_SQL} WHERE n.student_id = $1 AND n.sana >= $2 AND n.status IN ('kutilmoqda','tasdiqlandi')
        ORDER BY n.sana, n.boshlanish NULLS LAST, n.navbat_raqami LIMIT 10`, [user.id, today()]);
    if (!rows.length) return send(chatId, `Kelgusi navbatlaringiz yo'q.\nYangi navbat olish uchun «${BTN.yangi}» ni bosing.`);
    await send(chatId, '📋 <b>Kelgusi navbatlaringiz</b>');
    for (const n of rows) await send(chatId, cardText(n, false), { reply_markup: studentButtons(n) });
  }

  async function showXabarlar(chatId, user) {
    const { rows } = await db.query(
      `SELECT id, sarlavha, matn, oqilgan, created_at FROM bildirishnomalar WHERE user_id = $1
        ORDER BY created_at DESC, id DESC LIMIT 10`, [user.id]);
    if (!rows.length) return send(chatId, 'Hozircha bildirishnomalar yo\'q.');
    const text = rows.map((r) => `${r.oqilgan ? '▫️' : '🔹'} <i>${fmtDateTime(r.created_at)}</i>\n${r.sarlavha ? `<b>${esc(r.sarlavha)}</b>\n` : ''}${esc(r.matn)}`).join('\n\n');
    await send(chatId, `🔔 <b>So'nggi bildirishnomalar</b>\n\n${text}`);
    await db.query('UPDATE bildirishnomalar SET oqilgan = TRUE, oqilgan_vaqt = now() WHERE user_id = $1 AND id = ANY($2::bigint[]) AND NOT oqilgan',
      [user.id, rows.map((r) => r.id)]);
  }

  // ---- Eslatmalarim (kalendar/reminder) ---------------------------------------------------------
  const TUR_TUGMA = [['o', 'oddiy'], ['z', 'zarur'], ['m', 'majburiy']];

  async function showEslatmalar(chatId, user) {
    const royxat = (await eslatmalar.shaxsiyRoyxat(user.id, null)).slice(0, 10);
    await send(chatId, royxat.length ? '⏰ <b>Kelgusi eslatmalaringiz</b>' : '⏰ Kelgusi eslatmalaringiz yo\'q.',
      { reply_markup: { inline_keyboard: [[cb('➕ Yangi eslatma', 'en')]] } });
    for (const r of royxat) {
      await send(chatId, `${eslatmalar.TUR_BELGI[r.turi]} <b>${esc(r.sarlavha)}</b>\n${fmtDateTime(r.yuborish_vaqti)} · ${eslatmalar.TUR_LABEL[r.turi]}`,
        { reply_markup: { inline_keyboard: [[cb('🗑 O\'chirish', `ec:${r.id}`)]] } });
    }
  }

  async function eslatmaMatn(chatId, text) {
    await setState(chatId, 'es_vaqt', { matn: text.slice(0, 200) });
    return send(chatId, 'Qachon eslatilsin? Masalan:\n<code>ertaga 09:00</code>\n<code>25.11 14:30</code>\n<code>25.11.2026 14:30</code>\n(Toshkent vaqti. Bekor qilish: /bekor)');
  }

  async function eslatmaVaqt(chatId, state, text) {
    const v = parseVaqt(text);
    if (!v) return send(chatId, 'Vaqtni tushunmadim. Masalan: <code>ertaga 09:00</code> yoki <code>25.11 14:30</code>');
    await setState(chatId, 'es_tur', { ...state.data, sana: v.sana, soat: v.soat });
    return send(chatId,
      `📅 ${fmtDate(v.sana)} ${v.soat}\nDarajani tanlang:\n🔔 <b>Oddiy</b> — bir marta\n⚠️ <b>Zarur</b> — o'qimasangiz 30 daqiqadan keyin yana\n🚨 <b>Majburiy</b> — «Tushundim» bosmaguningizcha har 15 daqiqada`,
      { reply_markup: { inline_keyboard: [TUR_TUGMA.map(([k, v2]) => cb(`${eslatmalar.TUR_BELGI[v2]} ${eslatmalar.TUR_LABEL[v2]}`, `el:${k}`))] } });
  }

  async function showProfil(chatId, user) {
    await send(chatId,
      `👤 <b>${esc(fio(user))}</b>\nRol: ${esc(LABELS.ROLLAR[user.role] || user.role)}\nLogin: <code>${esc(user.login)}</code>\n` +
      `Telefon: ${user.phone ? esc(user.phone) : '—'}\n\nParol va telefonni saytda o'zgartirasiz. Chiqish: /chiqish`);
  }

  // ---- Talaba: navbat olish ustasi (5 qadam) ------------------------------------------------
  async function wizardBolimlar(chatId, user, messageId) {
    const list = await bookableBolimlar(user);
    if (!list.length) return edit(chatId, messageId, 'Hozircha navbat olish mumkin bo\'lgan bo\'limlar yo\'q.');
    await setState(chatId, 'nav', {});
    const rows = list.slice(0, MAX_TUGMA).map((b) => [cb(`${b.meniki ? '⭐ ' : ''}${b.nomi}`, `nb:${b.id}`)]);
    return edit(chatId, messageId, '📝 <b>Navbat olish</b>\n1/5 — Qaysi bo\'limga?', { reply_markup: { inline_keyboard: rows } });
  }

  async function wizardTurlar(chatId, messageId, bolimId) {
    const { rows: [bolim] } = await db.query('SELECT id, nomi FROM bolimlar WHERE id = $1 AND status', [bolimId]);
    if (!bolim) throw new AppError('Bo\'lim topilmadi', 404);
    const { rows: turlar } = await db.query('SELECT id, nomi FROM murojaat_turlari WHERE bolim_id = $1 AND status ORDER BY nomi', [bolimId]);
    if (!turlar.length) return edit(chatId, messageId, `«${esc(bolim.nomi)}» uchun murojaat turlari kiritilmagan.`, { reply_markup: { inline_keyboard: [[cb('⬅️ Orqaga', 'nw')]] } });
    await setState(chatId, 'nav', { bolim: bolimId });
    const rows = turlar.slice(0, MAX_TUGMA).map((t) => [cb(t.nomi, `nt:${t.id}`)]);
    rows.push([cb('⬅️ Orqaga', 'nw')]);
    return edit(chatId, messageId, `<b>${esc(bolim.nomi)}</b>\n2/5 — Murojaat turi:`, { reply_markup: { inline_keyboard: rows } });
  }

  async function wizardXodimlar(chatId, messageId, data) {
    const list = await bolimXodimlari(data.bolim);
    if (!list.length) return edit(chatId, messageId, 'Bu bo\'limda hozir qabul qiluvchi xodim yo\'q.', { reply_markup: { inline_keyboard: [[cb('⬅️ Orqaga', 'nw')]] } });
    const rows = list.slice(0, MAX_TUGMA).map((x) => [cb(`${qisqa(x)}${x.lavozim ? ` — ${x.lavozim}` : ''} (${x.kunlar.map((k) => KUN_QISQA[k]).join(', ')})`, `nx:${x.id}`)]);
    rows.unshift([cb('Farqi yo\'q (istalgan xodim)', 'nx:0')]);
    rows.push([cb('⬅️ Orqaga', 'nw')]);
    return edit(chatId, messageId, '3/5 — Kimga yozilasiz?', { reply_markup: { inline_keyboard: rows } });
  }

  async function wizardKunlar(chatId, messageId, data) {
    const days = (await availability({ bolimId: data.bolim, xodimId: data.xodim || null })).filter((d) => d.qabul && d.bosh > 0);
    if (!days.length) {
      return edit(chatId, messageId, 'Yaqin kunlarda bo\'sh joy yo\'q. Keyinroq urinib ko\'ring.', { reply_markup: { inline_keyboard: [[cb('⬅️ Orqaga', 'nw')]] } });
    }
    const btns = days.slice(0, MAX_TUGMA).map((d) => cb(`${KUN_QISQA[isoDow(d.sana)]} ${d.sana.slice(8)}.${d.sana.slice(5, 7)} · ${d.bosh}`, `nd:${d.sana}`));
    const rows = chunk(btns, 3);
    rows.push([cb('⬅️ Orqaga', 'nw')]);
    return edit(chatId, messageId, '4/5 — Sanani tanlang (yonida bo\'sh joylar soni):', { reply_markup: { inline_keyboard: rows } });
  }

  async function wizardSlotlar(chatId, messageId, data) {
    const groups = await daySlots({ bolimId: data.bolim, xodimId: data.xodim || null, sana: data.sana });
    const rows = [];
    let used = 0;
    for (const g of groups) {
      if (g.bosh <= 0) continue;
      rows.push([cb(`👤 ${qisqa(g)} · ${g.start_time}–${g.end_time}${g.xona ? ` · ${g.xona}-xona` : ''}`, 'x')]);
      if (g.jonli) {
        rows.push([cb(`Navbat olish (keyingi bo'sh №${g.keyingi})`, `ns:${g.qabul_vaqti_id}:0`)]);
        used += 2;
      } else {
        const slots = g.slots.filter((s) => s.mavjud).slice(0, Math.max(0, MAX_TUGMA - used));
        rows.push(...chunk(slots.map((s) => cb(s.boshlanish, `ns:${g.qabul_vaqti_id}:${s.navbat_raqami}`)), 4));
        used += slots.length + 1;
      }
    }
    if (!rows.length) {
      return edit(chatId, messageId, `${fmtDate(data.sana)} kuni bo'sh joy qolmadi.`, { reply_markup: { inline_keyboard: [[cb('⬅️ Boshqa sana', `nx:${data.xodim || 0}`)]] } });
    }
    rows.push([cb('⬅️ Boshqa sana', `nx:${data.xodim || 0}`)]);
    return edit(chatId, messageId, `5/5 — ${fmtDate(data.sana)} (${KUN_QISQA[isoDow(data.sana)]}) uchun vaqtni tanlang:`, { reply_markup: { inline_keyboard: rows } });
  }

  async function wizardBook(chatId, messageId, user, data, qvId, raqam) {
    if (!data.bolim || !data.tur || !isYmd(data.sana)) {
      await setState(chatId, 'bosh');
      return edit(chatId, messageId, 'Sessiya eskirgan. Qaytadan boshlang: ' + BTN.yangi);
    }
    try {
      await bandQilish({ studentId: user.id, qabulVaqtiId: qvId, sana: data.sana, navbatRaqami: raqam > 0 ? raqam : null, murojaatTuriId: data.tur, req: { ip: null } });
    } catch (e) {
      if (!e.expose) throw e;
      await send(chatId, `⚠️ ${esc(e.message)}`);
      return wizardSlotlar(chatId, messageId, data);          // slotlar yangilangan holda qaytadi (FR-NAV-04)
    }
    await setState(chatId, 'bosh');
    return edit(chatId, messageId, '✅ Navbat olindi! Tafsilotlar alohida xabarda yuboriladi. Navbatlaringiz: ' + BTN.mening);
  }

  // ---- Xabarlar ----------------------------------------------------------------------------
  async function onMessage(m) {
    const chatId = m.chat.id;
    const text = String(m.text || '').trim();
    if (m.chat.type !== 'private') {
      if (text.startsWith('/')) await send(chatId, 'Botdan faqat shaxsiy chatda foydalaning.');
      return;
    }
    const user = await linkedUser(chatId);
    if (user && !user.status) {                                  // bloklangan — ulanish uziladi
      await db.query('DELETE FROM tg_ulanish WHERE chat_id = $1', [chatId]);
      await send(chatId, 'Hisobingiz bloklangan.', { reply_markup: { remove_keyboard: true } });
      return;
    }
    const state = await getState(chatId);

    if (!user) {
      if (state.holat === 'login' && text && !text.startsWith('/')) {
        await setState(chatId, 'parol', { login: text.slice(0, 100) });
        return send(chatId, 'Endi <b>parolingizni</b> yozing. Yuborganingizdan keyin xabar chatdan o\'chiriladi.');
      }
      if (state.holat === 'parol' && text && !text.startsWith('/')) return onPassword(chatId, m, state);
      return askLogin(chatId);
    }
    if (user.parol_almashtirish) {
      return send(chatId, '⚠️ Parolni almashtirish kerak. Saytga kirib parolni yangilang, keyin botga qayta kiring (/start).');
    }

    // Buyruqlar
    if (text === '/start' || text === '/menu') {
      await setState(chatId, 'bosh');
      return send(chatId, `Asosiy menyu. ${esc(qisqa(user))}, nima qilamiz?`, { reply_markup: menuKb(user.role) });
    }
    if (text === '/chiqish' || text === BTN.chiqish) return logout(chatId, user);
    if (text === '/bekor') { await setState(chatId, 'bosh'); return send(chatId, 'Bekor qilindi.', { reply_markup: menuKb(user.role) }); }
    if (text === '/yordam') {
      return send(chatId, 'Menyudagi tugmalardan foydalaning. Chiqish: /chiqish, joriy amalni to\'xtatish: /bekor. Sayt va bot bir xil ma\'lumotlar bilan ishlaydi.');
    }

    // Menyu tugmalari
    const isStudent = user.role === 'student';
    if (text === BTN.yangi && isStudent) return wizardBolimlar(chatId, user, null);
    if (text === BTN.mening && isStudent) { await setState(chatId, 'bosh'); return showMyNavbatlar(chatId, user); }
    if (text === BTN.bugun && !isStudent) { await setState(chatId, 'bosh'); return showStaffList(chatId, user, 'bugun'); }
    if (text === BTN.kutilayotgan && !isStudent) { await setState(chatId, 'bosh'); return showStaffList(chatId, user, 'kutilayotgan'); }
    if (text === BTN.stat && user.role === 'admin') return showStat(chatId);
    if (text === BTN.xabar) return showXabarlar(chatId, user);
    if (text === BTN.profil) return showProfil(chatId, user);

    if (text === BTN.eslatma) { await setState(chatId, 'bosh'); return showEslatmalar(chatId, user); }
    if (state.holat === 'es_matn' && text) return eslatmaMatn(chatId, text);
    if (state.holat === 'es_vaqt' && text) return eslatmaVaqt(chatId, state, text);

    // Matnli javob kutilayotgan holatlar (sabab / javob)
    if ((state.holat === 'izoh' || state.holat === 'javob') && text && !isStudent) {
      const { navbat, to } = state.data;
      await setState(chatId, 'bosh');
      try {
        if (state.holat === 'izoh') await st.changeStatus({ actor: user, navbatId: navbat, yangi: TO[to], izoh: text, req: { ip: null } });
        else await st.setJavob({ actor: user, navbatId: navbat, javob: text, req: { ip: null } });
      } catch (e) {
        if (!e.expose) throw e;
        return send(chatId, `⚠️ ${esc(e.message)}`, { reply_markup: menuKb(user.role) });
      }
      const n = await loadCard(navbat);
      return send(chatId, `✅ Saqlandi\n\n${cardText(n, true)}`, { reply_markup: staffButtons(n) });
    }
    return send(chatId, 'Tushunmadim. Menyudan tanlang 👇', { reply_markup: menuKb(user.role) });
  }

  // ---- Inline tugmalar -------------------------------------------------------------------------
  async function onCallback(q) {
    const chatId = q.message?.chat?.id ?? q.from.id;
    const messageId = q.message?.message_id;
    const [kind, a, b] = String(q.data || '').split(':');
    if (kind === 'x') return answer(q.id);

    const user = await linkedUser(chatId);
    if (!user || !user.status || user.parol_almashtirish) {
      await answer(q.id, 'Avval tizimga kiring');
      return askLogin(chatId);
    }
    await answer(q.id);
    const isStudent = user.role === 'student';
    const state = await getState(chatId);
    const data = state.holat === 'nav' ? state.data : {};

    // Talaba ustasi
    if (['nw', 'nb', 'nt', 'nx', 'nd', 'ns', 'nc', 'ny', 'nn'].includes(kind) && !isStudent) throw forbidden();
    if (kind === 'nw') return wizardBolimlar(chatId, user, messageId);
    if (kind === 'nb') return wizardTurlar(chatId, messageId, Number(a));
    if (kind === 'nt') {
      if (!data.bolim) return wizardBolimlar(chatId, user, messageId);
      const { rows: [t] } = await db.query('SELECT id FROM murojaat_turlari WHERE id = $1 AND bolim_id = $2 AND status', [Number(a), data.bolim]);
      if (!t) throw new AppError('Murojaat turi topilmadi', 404);
      await setState(chatId, 'nav', { bolim: data.bolim, tur: t.id });
      return wizardXodimlar(chatId, messageId, { bolim: data.bolim });
    }
    if (kind === 'nx') {
      if (!data.bolim || !data.tur) return wizardBolimlar(chatId, user, messageId);
      const xodim = Number(a) || 0;
      if (xodim) {
        const { rows: [x] } = await db.query(
          'SELECT 1 FROM xodim_bolim xb JOIN users u ON u.id = xb.user_id AND u.status WHERE xb.user_id = $1 AND xb.bolim_id = $2', [xodim, data.bolim]);
        if (!x) throw new AppError('Xodim topilmadi', 404);
      }
      const next = { bolim: data.bolim, tur: data.tur, xodim };
      await setState(chatId, 'nav', next);
      return wizardKunlar(chatId, messageId, next);
    }
    if (kind === 'nd') {
      if (!data.bolim || !data.tur || !isYmd(a)) return wizardBolimlar(chatId, user, messageId);
      const next = { bolim: data.bolim, tur: data.tur, xodim: data.xodim || 0, sana: a };
      await setState(chatId, 'nav', next);
      return wizardSlotlar(chatId, messageId, next);
    }
    if (kind === 'ns') return wizardBook(chatId, messageId, user, data, Number(a), Number(b));

    // Eslatmalar: tasdiqlash, yangi eslatma, o'chirish
    if (kind === 'ek') {
      await eslatmalar.tasdiqla(user.id, Number(a));
      await quiet(api.call('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }));
      return send(chatId, '✅ Tasdiqlandi. Rahmat!');
    }
    if (kind === 'en') {
      await setState(chatId, 'es_matn');
      return send(chatId, '📝 Nima haqida eslatilsin? Matnni yozing (bekor qilish: /bekor):');
    }
    if (kind === 'el') {
      if (state.holat !== 'es_tur' || !state.data.matn) throw new AppError('Sessiya eskirgan. ' + BTN.eslatma + ' orqali qaytadan boshlang');
      const turi = Object.fromEntries(TUR_TUGMA)[a];
      if (!turi) throw new AppError('Daraja noto\'g\'ri');
      await setState(chatId, 'bosh');
      await eslatmalar.create({ actor: user, turi, sarlavha: state.data.matn, vaqt: eslatmalar.vaqtDan(state.data.sana, state.data.soat), auditoriya: { shaxsiy: true }, req: { ip: null } });
      return edit(chatId, messageId, `✅ Eslatma qo'yildi: ${fmtDate(state.data.sana)} ${state.data.soat} (${eslatmalar.TUR_LABEL[turi]})\nUni saytda ham ko'rasiz: /eslatmalarim`);
    }
    if (kind === 'ec') {
      await eslatmalar.bekor(user, Number(a), { ip: null });
      return edit(chatId, messageId, '🗑 Eslatma o\'chirildi.');
    }

    // Talaba: bekor qilish
    if (kind === 'nc') {
      const n = await loadCard(Number(a));
      if (!n || n.student_id !== user.id) throw new AppError('Navbat topilmadi', 404);
      return edit(chatId, messageId, `${cardText(n, false)}\n\n<b>Navbatni bekor qilasizmi?</b>`,
        { reply_markup: { inline_keyboard: [[cb('Ha, bekor qilish', `ny:${n.id}`), cb('Yo\'q', `nn:${n.id}`)]] } });
    }
    if (kind === 'nn') {
      const n = await loadCard(Number(a));
      if (!n || n.student_id !== user.id) throw new AppError('Navbat topilmadi', 404);
      return edit(chatId, messageId, cardText(n, false), { reply_markup: studentButtons(n) });
    }
    if (kind === 'ny') {
      const mine = await loadCard(Number(a));
      if (!mine || mine.student_id !== user.id) throw new AppError('Navbat topilmadi', 404);
      try {
        await st.cancelByStudent({ student: user, navbatId: Number(a), sabab: 'Telegram orqali bekor qilindi', req: { ip: null } });
      } catch (e) {
        if (!e.expose) throw e;
        return send(chatId, `⚠️ ${esc(e.message)}`);
      }
      const n = await loadCard(Number(a));
      return edit(chatId, messageId, cardText(n, false));
    }

    // Xodim/admin: holat va javob
    if (kind === 'sa' || kind === 'sj') {
      if (isStudent) throw forbidden();
      const id = Number(a);
      if (kind === 'sj') {
        await setState(chatId, 'javob', { navbat: id });
        return send(chatId, '💬 Talabaga javob matnini yozing (bekor qilish: /bekor):');
      }
      const to = b;
      if (!TO[to]) throw new AppError('Amal noto\'g\'ri');
      if (to === 'r' || to === 'b') {
        const n = await loadCard(id);
        if (!n) throw new AppError('Navbat topilmadi', 404);
        if (!(await navbatAccess(user, n, 'manage', {}))) throw forbidden();
        await setState(chatId, 'izoh', { navbat: id, to });
        return send(chatId, `${to === 'r' ? '❌ Rad etish' : '🚫 Bekor qilish'}: sababini yozing (talabaga yuboriladi). Bekor qilish: /bekor`);
      }
      await st.changeStatus({ actor: user, navbatId: id, yangi: TO[to], izoh: '', req: { ip: null } });
      const n = await loadCard(id);
      return edit(chatId, messageId, cardText(n, true), { reply_markup: staffButtons(n) });
    }
    return undefined;
  }

  async function handleUpdate(update) {
    const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? update.callback_query?.from?.id;
    try {
      if (update.message) await onMessage(update.message);
      else if (update.callback_query) await onCallback(update.callback_query);
    } catch (e) {
      if (e.expose) {
        if (chatId) await quiet(send(chatId, `⚠️ ${esc(e.message)}`));
      } else {
        log.error('telegram bot xatosi:', e.message);
        if (chatId) await quiet(send(chatId, 'Xatolik yuz berdi. Birozdan keyin qayta urinib ko\'ring.'));
      }
    }
  }

  return { handleUpdate };
}

module.exports = { createBot, BTN, esc };
