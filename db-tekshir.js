// Ishga tushirishdan oldin bazani tekshirish: node db-tekshir.js
require("dotenv").config({ quiet: true });
const { Client } = require("pg");

const BIZNING = [
  "users",
  "bolimlar",
  "guruhlar",
  "navbatlar",
  "qabul_vaqti",
  "murojaat_turlari",
  "bildirishnomalar",
  "sozlamalar",
  "student_info",
  "teacher_info",
  "xodim_bolim",
  "session",
  "audit_log",
  "reminder_jobs",
  "eslatma_xabar",
  "eslatma_xabar_qabul",
  "tg_ulanish",
  "tg_holat",
  "tg_login_urinish",
  "schema_migrations",
];

const url = process.env.DATABASE_URL || "";
if (!url) {
  console.log(
    "XATO: .env topilmadi yoki DATABASE_URL yo'q (fayl dekanat-app papkasida, nomi .env bo'lsin)",
  );
  process.exit(1);
}
console.log("Baza:", new URL(url).hostname);

(async () => {
  const c = new Client({
    connectionString: url,
    ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
  });
  try {
    await c.connect();
    const { rows } = await c.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
    );
    const names = rows.map((r) => r.table_name);
    console.log(`OK: ulandi. Public jadvallar: ${names.length}`);
    if (!names.length) {
      console.log(
        "Baza BO'SH — `npm run dev` hamma jadvalni o'zi yaratadi. Hammasi joyida.",
      );
      return;
    }
    console.log("Jadvallar:", names.join(", "));
    const hasMig = names.includes("schema_migrations");
    const clash = names.filter((n) => BIZNING.includes(n));
    if (hasMig)
      console.log(
        "Bu baza oldin shu loyiha bilan ishlagan — yangi migratsiyalar o'zi qo'llanadi.",
      );
    else if (clash.length) {
      console.log(
        "\n! DIQQAT: bazada boshqa loyiha jadvallari bor va nomlari shu loyiha bilan to'qnashadi:",
        clash.join(", "),
      );
      console.log(
        "  Bu bazani ishlatmang — Render'da yangi bo'sh baza yarating (yoki Neon'da).",
      );
    } else
      console.log(
        "Boshqa jadvallar bor, lekin to'qnashuv yo'q — ishlatsa bo'ladi.",
      );
  } catch (e) {
    console.log("XATO:", e.code || "", e.message);
    console.log(
      "Sabab: baza o'chgan (Render Free 30 kun), parol noto'g'ri yoki 5432 port yopiq (hotspot bilan sinang).",
    );
  } finally {
    await c.end().catch(() => {});
  }
})();
