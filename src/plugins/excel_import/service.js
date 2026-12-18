const ExcelJS = require('exceljs');
const bcrypt = require('bcryptjs');
const db = require('../../db/pool');
const { audit } = require('../../lib/audit');
const { userScope } = require('../../lib/scope');
const { forbidden, AppError } = require('../../lib/http');

const SHEETS = {
  Fakultetlar: ['nomi'],
  Yonalishlar: ['nomi', 'fakultet'],
  Guruhlar: ['nomi', 'kurs', 'fakultet', 'yonalish'],
  Talabalar: ['familiya', 'ism', 'otasining_ismi', 'login', 'parol', 'guruh', 'kurs', 'telefon'],
};
const clean = (v) => String(v ?? '').trim();
const key = (v) => clean(v).toLocaleLowerCase('uz-UZ');

function rowsFromSheet(ws, required) {
  if (!ws) return [];
  const headers = [];
  ws.getRow(1).eachCell((c, i) => { headers[i] = key(c.value); });
  const missing = required.filter((h) => !headers.includes(h));
  if (missing.length) throw new AppError(`"${ws.name}" varag'ida ustunlar yetishmaydi: ${missing.join(', ')}`);
  const out = [];
  for (let r = 2; r <= ws.rowCount; r += 1) {
    const obj = {};
    ws.getRow(r).eachCell((c, i) => { if (headers[i]) obj[headers[i]] = clean(c.value); });
    if (Object.values(obj).some(Boolean)) out.push({ ...obj, _row: r });
  }
  return out;
}

async function parseWorkbook(fileBuffer, actor, req) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(fileBuffer);
  const data = {};
  for (const [name, cols] of Object.entries(SHEETS)) data[name] = rowsFromSheet(wb.getWorksheet(name), cols);
  const count = Object.values(data).reduce((n, a) => n + a.length, 0);
  if (!count) throw new AppError('Excel faylda import qilinadigan qator topilmadi');
  if (count > 5000) throw new AppError('Bir martada ko‘pi bilan 5000 qator import qilish mumkin');

  const errors = [];
  const add = (sheet, row, msg) => errors.push({ sheet, row, msg });
  const facultyNames = new Set();
  const directionNames = new Set();
  const groupNames = new Set();
  const studentLogins = new Set();

  for (const x of data.Fakultetlar) {
    if (!x.nomi || x.nomi.length > 200) add('Fakultetlar', x._row, 'Fakultet nomi majburiy (200 belgigacha)');
    if (facultyNames.has(key(x.nomi))) add('Fakultetlar', x._row, 'Excel ichida takroriy fakultet');
    facultyNames.add(key(x.nomi));
  }
  for (const x of data.Yonalishlar) {
    if (!x.nomi || !x.fakultet) add('Yonalishlar', x._row, 'Yo‘nalish nomi va fakultet majburiy');
    if (directionNames.has(`${key(x.fakultet)}|${key(x.nomi)}`)) add('Yonalishlar', x._row, 'Takroriy yo‘nalish');
    directionNames.add(`${key(x.fakultet)}|${key(x.nomi)}`);
  }
  for (const x of data.Guruhlar) {
    const kurs = Number(x.kurs);
    if (!x.nomi || x.nomi.length > 50) add('Guruhlar', x._row, 'Guruh nomi majburiy (50 belgigacha)');
    if (!Number.isInteger(kurs) || kurs < 1 || kurs > 6) add('Guruhlar', x._row, 'Kurs 1 dan 6 gacha bo‘lishi kerak');
    if (!x.fakultet) add('Guruhlar', x._row, 'Fakultet ko‘rsatilmagan');
    if (groupNames.has(key(x.nomi))) add('Guruhlar', x._row, 'Excel ichida takroriy guruh');
    groupNames.add(key(x.nomi));
  }
  for (const x of data.Talabalar) {
    if (!x.familiya || !x.ism || !x.login || !x.guruh) add('Talabalar', x._row, 'Familiya, ism, login va guruh majburiy');
    if (!/^[A-Za-z0-9._@-]{3,100}$/.test(x.login || '')) add('Talabalar', x._row, 'Login 3–100 belgi, lotin harfi/raqam/._@-');
    if (!x.parol || x.parol.length < 8 || x.parol.length > 72) add('Talabalar', x._row, 'Parol 8–72 belgidan iborat bo‘lishi kerak');
    if (studentLogins.has(key(x.login))) add('Talabalar', x._row, 'Excel ichida takroriy login');
    studentLogins.add(key(x.login));
    const kurs = Number(x.kurs);
    if (!Number.isInteger(kurs) || kurs < 1 || kurs > 6) add('Talabalar', x._row, 'Kurs 1 dan 6 gacha bo‘lishi kerak');
  }

  const scope = actor.role === 'dekanat' ? await userScope(actor, req) : null;
  if (actor.role === 'dekanat' && !scope.fakultetId) throw forbidden('Sizga fakultet biriktirilmagan.');
  const { rows: faculties } = await db.query("SELECT id, nomi FROM bolimlar WHERE turi='fakultet' AND status=TRUE");
  const fMap = new Map(faculties.map((x) => [key(x.nomi), x]));
  for (const x of data.Fakultetlar) {
    if (fMap.has(key(x.nomi))) add('Fakultetlar', x._row, 'Bunday fakultet bazada mavjud');
  }
  const facultyNameSet = new Set([...fMap.keys(), ...data.Fakultetlar.map((x) => key(x.nomi))]);
  for (const x of [...data.Yonalishlar, ...data.Guruhlar]) {
    if (!facultyNameSet.has(key(x.fakultet))) add(x._row ? (data.Yonalishlar.includes(x) ? 'Yonalishlar' : 'Guruhlar') : '', x._row, 'Ko‘rsatilgan fakultet topilmadi');
  }
  const { rows: dirs } = await db.query('SELECT y.nomi, b.nomi AS fakultet FROM yonalishlar y JOIN bolimlar b ON b.id=y.fakultet_id');
  const dirKeys = new Set(dirs.map((x) => `${key(x.fakultet)}|${key(x.nomi)}`));
  for (const x of data.Yonalishlar) if (dirKeys.has(`${key(x.fakultet)}|${key(x.nomi)}`)) add('Yonalishlar', x._row, 'Bu yo‘nalish bazada mavjud');
  const { rows: groups } = await db.query('SELECT nomi, kurs FROM guruhlar');
  const groupSet = new Set(groups.map((x) => key(x.nomi)));
  for (const x of data.Guruhlar) if (groupSet.has(key(x.nomi))) add('Guruhlar', x._row, 'Guruh bazada mavjud');
  const { rows: users } = await db.query('SELECT lower(login) AS login FROM users');
  const loginSet = new Set(users.map((x) => x.login));
  for (const x of data.Talabalar) if (loginSet.has(key(x.login))) add('Talabalar', x._row, 'Login bazada band');
  const { rows: dbDirs } = await db.query('SELECT y.nomi, b.nomi AS fakultet FROM yonalishlar y JOIN bolimlar b ON b.id=y.fakultet_id');
  const knownDirs = new Set([...dbDirs, ...data.Yonalishlar].map((x) => `${key(x.fakultet)}|${key(x.nomi)}`));
  for (const x of data.Guruhlar) if (x.yonalish && !knownDirs.has(`${key(x.fakultet)}|${key(x.yonalish)}`)) add('Guruhlar', x._row, 'Yo‘nalish shu fakultetda topilmadi');
  const knownGroups = new Map(groups.map((x) => [key(x.nomi), Number(x.kurs)]));
  for (const x of data.Guruhlar) knownGroups.set(key(x.nomi), Number(x.kurs));
  for (const x of data.Talabalar) {
    if (!knownGroups.has(key(x.guruh))) add('Talabalar', x._row, 'Guruh Excel yoki bazada topilmadi');
    else if (knownGroups.get(key(x.guruh)) && knownGroups.get(key(x.guruh)) !== Number(x.kurs)) add('Talabalar', x._row, 'Talaba kursi guruh kursiga mos emas');
    const phone = clean(x.telefon).replace(/[\s\-()]/g, '');
    if (phone && !/^\+998\d{9}$/.test(phone) && !/^998\d{9}$/.test(phone) && !/^\d{9}$/.test(phone)) {
      add('Talabalar', x._row, 'Telefon formati: +998XXXXXXXXX');
    }
  }

  if (scope) {
    const allowed = key(faculties.find((f) => f.id === scope.fakultetId)?.nomi);
    for (const x of [...data.Yonalishlar, ...data.Guruhlar]) if (key(x.fakultet) !== allowed) add('Ruxsat', x._row, 'Dekanat faqat o‘z fakultetiga import qila oladi');
    if (data.Fakultetlar.length) add('Fakultetlar', 0, 'Fakultet yaratish faqat administrator uchun');
  }
  return { data, errors, counts: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length])) };
}

async function createBatch(actorId, parsed) {
  const { rows: [b] } = await db.query(
    `INSERT INTO excel_import_batches (created_by,payload,summary) VALUES ($1,$2,$3) RETURNING id`,
    [actorId, JSON.stringify(parsed.data), JSON.stringify({ counts: parsed.counts, errors: parsed.errors })],
  );
  return b.id;
}

async function confirmBatch(id, actor, req) {
  return db.tx(async (c) => {
    const { rows: [batch] } = await c.query(
      `SELECT * FROM excel_import_batches WHERE id=$1 AND created_by=$2 AND status='preview' AND expires_at>now() FOR UPDATE`,
      [id, actor.id],
    );
    if (!batch) throw new AppError('Import oldindan ko‘rish muddati tugagan yoki topilmadi. Excelni qayta yuklang.');
    if (batch.summary?.errors?.length) throw new AppError('Excel faylda xatolar bor. Ularni tuzatib, faylni qayta yuklang.');
    const d = batch.payload;
    const scope = actor.role === 'dekanat' ? await userScope(actor, req) : null;
    const faculties = new Map();
    const dirs = new Map();
    const groups = new Map();
    const created = { fakultet: 0, yonalish: 0, guruh: 0, talaba: 0 };

    for (const x of d.Fakultetlar || []) {
      const { rows: [f] } = await c.query("INSERT INTO bolimlar(nomi,turi,status) VALUES($1,'fakultet',TRUE) RETURNING id,nomi", [x.nomi]);
      faculties.set(key(f.nomi), f.id); created.fakultet += 1;
    }
    const { rows: existingFacs } = await c.query("SELECT id,nomi FROM bolimlar WHERE turi='fakultet' AND status=TRUE");
    for (const f of existingFacs) faculties.set(key(f.nomi), f.id);
    if (scope && (d.Fakultetlar || []).length) throw forbidden('Dekanat fakultet yarata olmaydi');
    for (const x of d.Yonalishlar || []) {
      const fid = faculties.get(key(x.fakultet));
      if (!fid) throw new AppError(`Fakultet topilmadi: ${x.fakultet}`);
      const { rows: [y] } = await c.query('INSERT INTO yonalishlar(nomi,fakultet_id) VALUES($1,$2) RETURNING id', [x.nomi, fid]);
      dirs.set(`${key(x.fakultet)}|${key(x.nomi)}`, y.id); created.yonalish += 1;
    }
    const { rows: existingDirs } = await c.query('SELECT y.id,y.nomi,b.nomi AS fakultet FROM yonalishlar y JOIN bolimlar b ON b.id=y.fakultet_id');
    for (const y of existingDirs) dirs.set(`${key(y.fakultet)}|${key(y.nomi)}`, y.id);
    for (const x of d.Guruhlar || []) {
      const fid = faculties.get(key(x.fakultet));
      if (!fid) throw new AppError(`Fakultet topilmadi: ${x.fakultet}`);
      if (scope && fid !== scope.fakultetId) throw forbidden('Fakultet sizning doirangizda emas');
      const did = x.yonalish ? dirs.get(`${key(x.fakultet)}|${key(x.yonalish)}`) : null;
      const { rows: [g] } = await c.query(
        'INSERT INTO guruhlar(nomi,kurs,fakultet_id,yonalish_id) VALUES($1,$2,$3,$4) RETURNING nomi',
        [x.nomi, Number(x.kurs), fid, did || null],
      );
      groups.set(key(g.nomi), g.nomi); created.guruh += 1;
    }
    const { rows: existingGroups } = await c.query('SELECT nomi FROM guruhlar');
    for (const g of existingGroups) groups.set(key(g.nomi), g.nomi);
    for (const x of d.Talabalar || []) {
      const group = groups.get(key(x.guruh));
      if (!group) throw new AppError(`Guruh topilmadi: ${x.guruh}`);
      const { rows: [g] } = await c.query('SELECT fakultet_id FROM guruhlar WHERE nomi=$1', [group]);
      if (scope && g.fakultet_id !== scope.fakultetId) throw forbidden('Talaba guruhi sizning fakultetingizga tegishli emas');
      const phone = clean(x.telefon).replace(/[\s\-()]/g, '');
      const normalizedPhone = !phone ? null : /^\+998\d{9}$/.test(phone) ? phone : /^998\d{9}$/.test(phone) ? `+${phone}` : /^\d{9}$/.test(phone) ? `+998${phone}` : false;
      if (normalizedPhone === false) throw new AppError(`Talaba ${x.login}: telefon formati noto‘g‘ri`);
      const { rows: [u] } = await c.query(
        `INSERT INTO users(ism,familiya,ochestva,login,parol,role,phone,parol_almashtirish)
         VALUES($1,$2,$3,$4,$5,'student',$6,TRUE) RETURNING id`,
        [x.ism, x.familiya, x.otasining_ismi || null, x.login, await bcrypt.hash(x.parol, 10), normalizedPhone],
      );
      await c.query('INSERT INTO student_info(user_id,guruh,kurs) VALUES($1,$2,$3)', [u.id, group, Number(x.kurs)]);
      created.talaba += 1;
    }
    await c.query("UPDATE excel_import_batches SET status='done' WHERE id=$1", [id]);
    await audit({ client: c, req, amal: 'excel.import', obyekt: 'excel_import_batches', yangi: created });
    return created;
  });
}

function makeTemplate() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Dekanat App';
  for (const [name, headers] of Object.entries(SHEETS)) {
    const ws = wb.addWorksheet(name);
    ws.addRow(headers);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.columns = headers.map((h) => ({ header: h, key: h, width: Math.max(18, h.length + 4) }));
  }
  return wb.xlsx.writeBuffer();
}

module.exports = { parseWorkbook, createBatch, confirmBatch, makeTemplate };
