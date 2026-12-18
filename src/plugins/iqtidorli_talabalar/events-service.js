const db = require('../../db/pool');
const { AppError } = require('../../lib/http');

async function faculties() {
  const { rows } = await db.query("SELECT id, nomi FROM bolimlar WHERE turi='fakultet' AND status=TRUE ORDER BY nomi");
  return rows;
}

async function createEvent(actorId, data) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const facultyIds = [...new Set(data.fakultet_ids)];
    const groupCodes = data.guruh_kodlari.split(/[;,\n]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 2).slice(0, 30);
    const validFaculties = await client.query("SELECT id FROM bolimlar WHERE turi='fakultet' AND status=TRUE AND id=ANY($1::bigint[])", [facultyIds]);
    if (validFaculties.rows.length !== facultyIds.length) throw new AppError('Tanlangan fakultetlardan biri topilmadi. Sahifani yangilang.', 400);
    const keywords = data.kalit_sozlar.split(/[;,\n]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 2).slice(0, 15);
    const { rows: [event] } = await client.query(
      `INSERT INTO iqtidorli_talabalar_tadbirlar
       (nomi,turi,tavsif,sana,boshlanish_vaqti,manzil,tashkilotchi,fakultet_ids,guruh_kodlari,kalit_sozlar,created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::bigint[],$9::text[],$10::text[],$11) RETURNING *`,
      [data.nomi,data.turi,data.tavsif || null,data.sana,data.boshlanish_vaqti,data.manzil,data.tashkilotchi || null,facultyIds,groupCodes,keywords,actorId]);

    // 1) Avval tanlangan sohaga tegishli fakultet talabalariga taklif.
    // 2) Boshqa fakultetlardan tasdiqlangan yutuqlari kalit so'zlarga mos talabalar.
    await client.query(
      `WITH students AS (
         SELECT u.id AS student_id, g.fakultet_id, lower(si.guruh) AS guruh
           FROM users u JOIN student_info si ON si.user_id=u.id
           JOIN guruhlar g ON g.nomi=si.guruh
          WHERE u.role='student' AND u.status=TRUE
       ), candidates AS (
         SELECT s.student_id, 'fakultet'::varchar AS tavsiya_turi,
                'Tadbirga mos fakultet yoki guruh yo‘nalishi'::varchar AS tavsiya_izohi
           FROM students s WHERE s.fakultet_id = ANY($1::bigint[]) OR s.guruh = ANY($2::text[])
         UNION ALL
         SELECT DISTINCT s.student_id, 'iqtidor'::varchar,
                'Tasdiqlangan yutuqlari tadbir kalit so‘zlariga mos'::varchar
           FROM students s
           JOIN iqtidorli_talabalar_yutuqlar y ON y.student_id=s.student_id AND y.status='tasdiqlandi'
          WHERE NOT (s.fakultet_id = ANY($1::bigint[]) OR s.guruh = ANY($2::text[]))
            AND cardinality($3::text[]) > 0
            AND EXISTS (
              SELECT 1 FROM unnest($3::text[]) kw
               WHERE concat_ws(' ', y.nomi, y.tavsif, y.natija, y.tashkilot)::text ILIKE '%' || kw || '%'
            )
       )
       INSERT INTO iqtidorli_talabalar_takliflar(tadbir_id,student_id,tavsiya_turi,tavsiya_izohi)
       SELECT $4, student_id, tavsiya_turi, tavsiya_izohi FROM candidates
       ON CONFLICT (tadbir_id,student_id) DO NOTHING`,
      [facultyIds,groupCodes,keywords,event.id]);
    await client.query('COMMIT');
    return event;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}

async function listEvents(actor) {
  const scope = actor.role === 'admin' ? '' : 'WHERE e.created_by=$1';
  const params = actor.role === 'admin' ? [] : [actor.id];
  const { rows } = await db.query(
    `SELECT e.*, u.ism AS creator_ism, u.familiya AS creator_familiya,
       count(t.id)::int AS takliflar_soni,
       count(t.id) FILTER (WHERE t.javob='qabul_qildi')::int AS qabul_qildi,
       count(t.id) FILTER (WHERE t.javob='rad etdi')::int AS rad_etdi
     FROM iqtidorli_talabalar_tadbirlar e JOIN users u ON u.id=e.created_by
     LEFT JOIN iqtidorli_talabalar_takliflar t ON t.tadbir_id=e.id
     ${scope} GROUP BY e.id,u.id ORDER BY e.sana DESC,e.boshlanish_vaqti DESC,e.id DESC`, params);
  return rows;
}

async function eventDetails(id, actor) {
  const scope = actor.role === 'admin' ? '' : 'AND e.created_by=$2';
  const params = actor.role === 'admin' ? [id] : [id, actor.id];
  const { rows } = await db.query(
    `SELECT e.*,u.ism AS creator_ism,u.familiya AS creator_familiya,
      count(t.id)::int AS takliflar_soni,
      count(t.id) FILTER (WHERE t.javob='qabul_qildi')::int AS qabul_qildi,
      count(t.id) FILTER (WHERE t.javob='rad etdi')::int AS rad_etdi,
      count(t.id) FILTER (WHERE t.javob='kutilmoqda')::int AS javobsiz
     FROM iqtidorli_talabalar_tadbirlar e JOIN users u ON u.id=e.created_by
     LEFT JOIN iqtidorli_talabalar_takliflar t ON t.tadbir_id=e.id
     WHERE e.id=$1 ${scope} GROUP BY e.id,u.id`, params);
  return rows[0] || null;
}

async function invitationList(eventId) {
  const { rows } = await db.query(
    `SELECT t.*,u.ism,u.familiya,u.ochestva,si.guruh,si.kurs,g.fakultet_id,b.nomi AS fakultet_nomi
       FROM iqtidorli_talabalar_takliflar t JOIN users u ON u.id=t.student_id
       LEFT JOIN student_info si ON si.user_id=u.id
       LEFT JOIN guruhlar g ON g.nomi=si.guruh
       LEFT JOIN bolimlar b ON b.id=g.fakultet_id
      WHERE t.tadbir_id=$1
      ORDER BY CASE t.javob WHEN 'qabul_qildi' THEN 0 WHEN 'kutilmoqda' THEN 1 ELSE 2 END,
               CASE t.tavsiya_turi WHEN 'fakultet' THEN 0 ELSE 1 END,t.created_at`, [eventId]);
  return rows;
}

async function myInvitations(studentId) {
  const { rows } = await db.query(
    `SELECT t.id AS taklif_id,t.javob,t.tavsiya_turi,t.tavsiya_izohi,
       e.id AS tadbir_id,e.nomi,e.turi,e.tavsif,e.sana,e.boshlanish_vaqti,e.manzil,e.tashkilotchi,e.holat
     FROM iqtidorli_talabalar_takliflar t JOIN iqtidorli_talabalar_tadbirlar e ON e.id=t.tadbir_id
     WHERE t.student_id=$1 ORDER BY e.sana DESC,e.boshlanish_vaqti DESC,t.id DESC`, [studentId]);
  return rows;
}

async function respond(invitationId, studentId, answer) {
  const { rows } = await db.query(
    `UPDATE iqtidorli_talabalar_takliflar t SET javob=$3,javob_vaqti=now()
      FROM iqtidorli_talabalar_tadbirlar e
     WHERE t.id=$1 AND t.student_id=$2 AND t.tadbir_id=e.id AND e.holat='faol'
       AND t.javob='kutilmoqda'
       AND (e.sana > (now() AT TIME ZONE 'Asia/Tashkent')::date OR
            (e.sana = (now() AT TIME ZONE 'Asia/Tashkent')::date AND e.boshlanish_vaqti >= (now() AT TIME ZONE 'Asia/Tashkent')::time))
     RETURNING t.*`, [invitationId,studentId,answer]);
  return rows[0] || null;
}

module.exports = { faculties, createEvent, listEvents, eventDetails, invitationList, myInvitations, respond };
