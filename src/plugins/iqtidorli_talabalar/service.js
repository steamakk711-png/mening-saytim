const db = require('../../db/pool');
const { userScope } = require('../../lib/scope');

const SELECT_BASE = `SELECT y.*, u.ism, u.familiya, u.ochestva, si.guruh, si.kurs,
  reviewer.ism AS reviewer_ism, reviewer.familiya AS reviewer_familiya
  FROM iqtidorli_talabalar_yutuqlar y
  JOIN users u ON u.id = y.student_id
  LEFT JOIN student_info si ON si.user_id = u.id
  LEFT JOIN users reviewer ON reviewer.id = y.reviewed_by`;

async function canSeeStudent(actor, studentId, req) {
  if (actor.role === 'admin') return true;
  if (actor.role === 'dekanat') {
    const scope = await userScope(actor, req);
    if (!scope.fakultetId) return false;
    const { rows } = await db.query(
      `SELECT 1 FROM student_info si JOIN guruhlar g ON g.nomi = si.guruh
       WHERE si.user_id = $1 AND g.fakultet_id = $2`, [studentId, scope.fakultetId]);
    return rows.length > 0;
  }
  if (actor.role === 'tyutor') {
    const { rows } = await db.query(
      `SELECT 1 FROM student_info si JOIN tyutor_guruh tg ON tg.guruh = si.guruh
       WHERE si.user_id = $1 AND tg.tyutor_id = $2`, [studentId, actor.id]);
    return rows.length > 0;
  }
  if (actor.role === 'teacher' || actor.role === 'xodim') {
    const { rows } = await db.query(
      `SELECT 1 FROM student_info si JOIN guruhlar g ON g.nomi = si.guruh
       JOIN xodim_bolim xb ON xb.user_id = $2
       WHERE si.user_id = $1 AND EXISTS (
         WITH RECURSIVE down AS (SELECT id,parent_id FROM bolimlar WHERE id=g.fakultet_id UNION ALL SELECT b.id,b.parent_id FROM bolimlar b JOIN down d ON b.parent_id=d.id)
         SELECT 1 FROM down WHERE id=xb.bolim_id
       )`, [studentId, actor.id]);
    return rows.length > 0;
  }
  return actor.role === 'student' && Number(actor.id) === Number(studentId);
}

async function listForUser(studentId) {
  const { rows } = await db.query(`${SELECT_BASE} WHERE y.student_id = $1 ORDER BY y.sana DESC, y.id DESC`, [studentId]);
  return rows;
}

async function getById(id) {
  const { rows } = await db.query(`${SELECT_BASE} WHERE y.id = $1`, [id]);
  return rows[0] || null;
}

async function listForManager({ actor, req, status, turi, q, limit = 150 }) {
  const values = [];
  const where = [];
  if (status) { values.push(status); where.push(`y.status = $${values.length}`); }
  if (turi) { values.push(turi); where.push(`y.turi = $${values.length}`); }
  if (q) { values.push(`%${q}%`); where.push(`(y.nomi ILIKE $${values.length} OR u.ism ILIKE $${values.length} OR u.familiya ILIKE $${values.length} OR si.guruh ILIKE $${values.length})`); }
  if (actor.role === 'dekanat') {
    const scope = await userScope(actor, req);
    if (!scope.fakultetId) return [];
    values.push(scope.fakultetId);
    where.push(`EXISTS (SELECT 1 FROM guruhlar g WHERE g.nomi = si.guruh AND g.fakultet_id = $${values.length})`);
  } else if (actor.role === 'tyutor') {
    values.push(actor.id);
    where.push(`EXISTS (SELECT 1 FROM tyutor_guruh tg WHERE tg.guruh = si.guruh AND tg.tyutor_id = $${values.length})`);
  } else if (actor.role !== 'admin') {
    values.push(actor.id);
    where.push(`EXISTS (SELECT 1 FROM guruhlar g JOIN xodim_bolim xb ON xb.user_id = $${values.length} WHERE g.nomi = si.guruh AND EXISTS (WITH RECURSIVE down AS (SELECT id,parent_id FROM bolimlar WHERE id=g.fakultet_id UNION ALL SELECT b.id,b.parent_id FROM bolimlar b JOIN down d ON b.parent_id=d.id) SELECT 1 FROM down WHERE id=xb.bolim_id))`);
  }
  values.push(limit);
  const sql = `${SELECT_BASE} WHERE ${where.length ? where.join(' AND ') : 'TRUE'} ORDER BY y.created_at DESC, y.id DESC LIMIT $${values.length}`;
  const { rows } = await db.query(sql, values);
  return rows;
}

async function stats(actor, req) {
  const params = [];
  let scopeSql = '';
  if (actor.role === 'dekanat') {
    const scope = await userScope(actor, req);
    if (!scope.fakultetId) return { jami: 0, kutilmoqda: 0, tasdiqlandi: 0, rad_etildi: 0, talabalar: 0 };
    params.push(scope.fakultetId);
    scopeSql = `AND EXISTS (SELECT 1 FROM student_info si JOIN guruhlar g ON g.nomi = si.guruh WHERE si.user_id = y.student_id AND g.fakultet_id = $1)`;
  } else if (actor.role === 'tyutor') {
    params.push(actor.id);
    scopeSql = `AND EXISTS (SELECT 1 FROM student_info si JOIN tyutor_guruh tg ON tg.guruh = si.guruh WHERE si.user_id = y.student_id AND tg.tyutor_id = $1)`;
  } else if (actor.role === 'teacher' || actor.role === 'xodim') {
    params.push(actor.id);
    scopeSql = `AND EXISTS (SELECT 1 FROM student_info si JOIN guruhlar g ON g.nomi = si.guruh JOIN xodim_bolim xb ON xb.user_id = $1 WHERE si.user_id = y.student_id AND EXISTS (WITH RECURSIVE down AS (SELECT id,parent_id FROM bolimlar WHERE id=g.fakultet_id UNION ALL SELECT b.id,b.parent_id FROM bolimlar b JOIN down d ON b.parent_id=d.id) SELECT 1 FROM down WHERE id=xb.bolim_id))`;
  }
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS jami,
      count(*) FILTER (WHERE status='kutilmoqda')::int AS kutilmoqda,
      count(*) FILTER (WHERE status='tasdiqlandi')::int AS tasdiqlandi,
      count(*) FILTER (WHERE status='rad_etildi')::int AS rad_etildi,
      count(DISTINCT student_id)::int AS talabalar
     FROM iqtidorli_talabalar_yutuqlar y WHERE TRUE ${scopeSql}`, params);
  return r;
}

async function create(studentId, data) {
  const { rows: [row] } = await db.query(
    `INSERT INTO iqtidorli_talabalar_yutuqlar
      (student_id,turi,nomi,tavsif,daraja,tashkilot,sana,natija,dalil_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [studentId,data.turi,data.nomi,data.tavsif || null,data.daraja,data.tashkilot || null,data.sana,data.natija || null,data.dalil_url || null]);
  return row;
}

async function updatePending(id, studentId, data) {
  const { rows } = await db.query(
    `UPDATE iqtidorli_talabalar_yutuqlar SET turi=$3, nomi=$4, tavsif=$5, daraja=$6,
      tashkilot=$7, sana=$8, natija=$9, dalil_url=$10, updated_at=now()
     WHERE id=$1 AND student_id=$2 AND status='kutilmoqda' RETURNING *`,
    [id,studentId,data.turi,data.nomi,data.tavsif || null,data.daraja,data.tashkilot || null,data.sana,data.natija || null,data.dalil_url || null]);
  return rows[0] || null;
}

async function review(id, reviewerId, status, izoh) {
  const { rows } = await db.query(
    `UPDATE iqtidorli_talabalar_yutuqlar SET status=$2, izoh=$3, reviewed_by=$4,
      reviewed_at=now(), updated_at=now()
     WHERE id=$1 AND status='kutilmoqda' RETURNING *`, [id,status,izoh || null,reviewerId]);
  return rows[0] || null;
}

module.exports = { canSeeStudent, listForUser, getById, listForManager, stats, create, updatePending, review };
