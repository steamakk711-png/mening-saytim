# Dekanat App v2 — elektron qabul va navbat tizimi

Talabalar dekanat, kafedra va boshqa bo'lim xodimlari qabuliga onlayn navbat oladi; xodimlar haftalik qabul jadvalini kiritadi va navbatlarni boshqaradi.
Bu — TZ'dagi **MVP (Faza 0–4)**: xavfsizlik tuzatishlari, yangi DB sxemasi, bo'limlar, qabul jadvali va navbat yadrosi.

**Stek:** Node.js 22 · Express 4 · Handlebars (SSR) + htmx · PostgreSQL 15+ (Render: 16)

---

## 1. Lokal ishga tushirish (Windows / macOS / Linux)

```bash
npm install
copy .env.example .env        # macOS/Linux: cp .env.example .env
# .env ni to'ldiring (pastdagi jadval)
npm run migrate               # jadvallar + birinchi admin
npm run seed                  # (ixtiyoriy) demo ma'lumotlar — faqat lokal/staging!
npm run dev                   # http://localhost:3000
```

Demo loginlar (`npm run seed` dan keyin, parol hammasida `parol123`):

| Login | Rol | Nimani ko'rish mumkin |
|---|---|---|
| `admin` | administrator | `.env` dagi `ADMIN_PAROL`; birinchi kirishda parolni almashtiradi |
| `dekan_at` | dekanat (AT fakulteti) | panel, fakultet foydalanuvchilari, jadvallar, navbatlar |
| `zamdekan_at` | dekanat | |
| `karimova` | o'qituvchi (kafedra + dekanat maslahatchisi) | bugungi navbat, 2 bo'lim nomidan qabul |
| `tyutor_at` | tyutor (AT-21-01) | guruh talabalari va navbatlari |
| `registrator` | bo'lim xodimi | Du–Ju 09:00–12:00 qabul |
| `dekan_iq` | dekanat (Iqtisodiyot) | boshqa fakultet — AT ma'lumotlarini ko'rmaydi |
| `talaba1` … `talaba5` | talaba | navbatga yozilish |

## 2. Muhit o'zgaruvchilari (`.env`)

| O'zgaruvchi | Misol | Izoh |
|---|---|---|
| `NODE_ENV` | `production` | prod'da `secure` cookie |
| `DATABASE_URL` | `postgres://...` | Render ichida **Internal URL**, lokaldan **External URL** |
| `DB_SSL` | `false` / `true` | Internal URL — `false`, External URL — `true` |
| `SESSION_SECRET` | 64 ta tasodifiy belgi | `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `CRON_SECRET` | tasodifiy satr | `/internal/cron/*` himoyasi |
| `ADMIN_LOGIN`, `ADMIN_PAROL` | `admin`, `kamida8belgi` | faqat faol admin bo'lmasa ishlatiladi; keyin o'chirib qo'ying |
| `PORT` | `3000` | Render o'zi beradi |
| `APP_URL` | `https://dekanat.onrender.com` | |
| `TELEGRAM_BOT_TOKEN` | `123456:ABC...` | @BotFather bergan token. Bo'sh bo'lsa bot ishga tushmaydi, sayt to'liq ishlayveradi |
| `TELEGRAM_POLLING` | `true` / `false` | botni jarayon ichida ishga tushirish (standart: yoqilgan) |
| `ESLATMA_SCHEDULER` | `true` / `false` | jarayon ichidagi eslatma scheduler'i (standart: yoqilgan). `false` — faqat tashqi cron ishlatiladi |
| `ESLATMA_INTERVAL_SEC` | `60` | scheduler necha soniyada bir aylanadi (15–3600) |

## 3. Mavjud (v1) baza bilan ishlash

`npm run migrate` bo'sh bazada jadvallarni yaratadi, v1 jadvallari bor bazada esa ularni **o'chirmasdan kengaytiradi**:

- `users`: `parol_almashtirish` qo'shiladi, sanalar `timestamptz` ga o'tadi, rollar 6 ta rolga moslanadi (`mudir` → `teacher`).
- `qabul_vaqti`: `bigint` daqiqalar → `TIME`, `week_date` → `hafta_kuni`, xodim `teacher_info/dekanat_user_info.qabul_vaqti` orqali topiladi; eski qabul jonli navbat (20 joy) sifatida ochiladi.
- `bolimlar`: `fakultet` turi qo'shiladi; fakultetsiz dekanat/kafedralar avtomatik **"Asosiy fakultet"** ichiga joylanadi (nomini Bo'limlar sahifasida o'zgartiring). `tyutorlar`/`xizmat` turlari → `bolim`.
- `xodim_bolim`: lavozim nomi `lavozimlar` dan ko'chiriladi; `guruhlar` talabalardagi guruh nomlaridan to'ldiriladi.
- Eski `bildirishnomalar` → `bildirishnomalar_v1` nomi bilan saqlanadi. `murojaatlar`, `qabul_jadvali`, `qabul_slotlari`, `lavozimlar` tegilmaydi.
- v1 ning v2 ishlatmaydigan ustunlari o'chirilmaydi, faqat majburiy (NOT NULL) emas bo'ladi.

Hammasi bitta tranzaksiyada: xato bo'lsa baza o'zgarmaydi. Baribir avval zaxira oling:

```bash
pg_dump "EXTERNAL_DATABASE_URL" -Fc -f backup_v1.dump
npm run migrate
```

Bazaning tuzilishini tekshirish uchun: `node schema-dump.js` → `schema-dump.txt` (faqat o'qiydi; parol va shaxsiy ma'lumot yozilmaydi).

## 4. Render'ga deploy

`render.yaml` (Blueprint) mavjud PostgreSQL bazasini qayta yaratmasdan web servisni sozlaydi. Blueprint yaratilganda Render Dashboard so‘ragan `DATABASE_URL` maydoniga mavjud bazaning **Internal Database URL** manzilini kiriting (`DB_SSL=false`). Lokal kompyuterdan External URL ishlatilsa `DB_SSL=true` bo‘ladi. Qo'lda sozlasangiz:

| Sozlama | Qiymat |
|---|---|
| Build Command | `npm ci` |
| Start Command | `npm start` (migratsiyalar start'da avtomatik, idempotent) |
| Health Check Path | `/healthz` |
| Region | PostgreSQL bilan bir xil (Oregon; mavjud DB uchun) |

**Rejalashtirilgan ish (BR-07, avto-"kelmadi")** — har 15 daqiqada:
```bash
curl -X POST -H "X-Cron-Secret: $CRON_SECRET" https://SIZNING-APP.onrender.com/internal/cron/kelmadi
```
Render Cron Job, GitHub Actions `schedule` yoki cron-job.org dan chaqirish mumkin.

> Render Free: web servis 15 daqiqada uxlaydi, Free Postgres 30 kunda muddati tugaydi va backup yo'q — faqat sinov uchun.

## 5. Avtomatik eslatmalar va bildirishnomalar

**Nima qiladi**
- Talabaga navbatdan **24 soat** va **1 soat** oldin eslatma (vaqtlar `Sozlamalar → Avtomatik eslatmalar` da o'zgaradi, masalan `48, 3, 1`).
- Navbat bekor qilinsa / rad etilsa / yakunlansa — rejalashtirilgan eslatmalar bekor qilinadi va yuborilmaydi.
- Navbat vaqti o'zgarsa — eski eslatmalar bekor qilinib, yangi vaqtga qayta rejalashtiriladi.
- Qo'lda tasdiqlash rejimida navbat N soat (standart 24) "kutilmoqda" holatida tursa — mas'ul xodimga eslatma.
- Navbat holati o'zgarganda (tasdiqlandi/rad/bekor/javob) talabaga bildirishnoma (bu oldin ham yozilardi, endi ilovada ko'rinadi).
- Navigatsiyada 🔔 belgisi va o'qilmaganlar soni, `/bildirishnomalar` sahifasi (sana, sarlavha, matn, o'qilgan/o'qilmagan, «barchasini o'qilgan»). Har kim faqat o'zinikini ko'radi.
- Admin: `/admin/eslatmalar` — rejalashtirilgan/yuborilgan/bekor/xato eslatmalar tarixi (xato matni bilan).

**Qanday ishlaydi**
- Migratsiya `003_eslatmalar.sql`: mavjud `bildirishnomalar` jadvali kengaytiriladi (`sarlavha, turi, oqilgan, oqilgan_vaqt, havola`), yangi `reminder_jobs` jadvali va `sozlamalar` kalitlari (`eslatma_*`). Eski outbox xabarlari «o'qilgan» deb belgilanadi (foydalanuvchiga ko'chki chiqmasligi uchun). Migratsiya `npm start` da avtomatik.
- Eslatmalar **faqat PostgreSQL'da** (`reminder_jobs`) turadi — Render qayta ishga tushsa ham yo'qolmaydi. Ishga tushganda scheduler barcha faol kelgusi navbatlar uchun eslatmalarni qayta tekshirib, yetishmaganini yaratadi (ilgari band qilingan navbatlar ham).
- Takrorlanmaslik: har eslatmada noyob `dedupe_key` + yuborish `FOR UPDATE SKIP LOCKED` tranzaksiyasida (bildirishnoma va «yuborildi» belgisi birga yoziladi) — bir nechta instans bo'lsa ham bir marta.
- Xato: bitta eslatma xato bersa logga yoziladi, 5 daqiqadan keyin qayta uriniladi (3 martagacha, keyin `xato`), qolganlari davom etadi. Eslatma rejalashtirishdagi xato bron/holat o'zgarishini bekor qilmaydi.
- Yuborish oldidan navbat holati va vaqti qayta tekshiriladi.
- Vaqtlar `timestamptz`da, ko'rsatishda Asia/Tashkent.
- Kanal: hozircha faqat ilova ichida. Telegram/email — Faza 5 (tashqi tokenlar `.env` orqali bo'ladi); `bildirishnomalar.holat='kutmoqda'` qatorlari Telegram ishchisi uchun outbox bo'lib qolgan.

**Render**
- Scheduler jarayon ichida ishlaydi (`npm start` bilan), qo'shimcha servis shart emas.
- Free tarifda servis 15 daqiqada uxlaydi — uxlagan servisda eslatma ketmaydi. Shuning uchun (yoki bir nechta instans bo'lsa) har 1–5 daqiqada tashqi cron qo'ying (Render Cron Job / cron-job.org / GitHub Actions):
```bash
curl -X POST -H "X-Cron-Secret: $CRON_SECRET" https://SIZNING-APP.onrender.com/internal/cron/eslatmalar
```
  Bu endpoint scheduler bilan birga ishlasa ham xavfsiz. Pullik (uxlamaydigan) tarifda tashqi cron shart emas.
- Qo'shimcha muhit o'zgaruvchilari kerak emas (`ESLATMA_*` ixtiyoriy).

### 5.1 Telegram bot

**Ulash:** Telegramda @BotFather → `/newbot` → token oling → `.env` / Render'da `TELEGRAM_BOT_TOKEN` ga yozing → `npm start`. Boshqa sozlama kerak emas (long polling, webhook shart emas).

**Kirish:** botga `/start` → login → parol. Parol yuborilgach xabar chatdan o'chiriladi. Tekshiruv saytdagi bilan bir xil (bcrypt, bloklangan hisob kirmaydi, vaqtinchalik parolli foydalanuvchi avval saytda parolni almashtiradi). 15 daqiqada 5 ta noto'g'ri urinishdan keyin vaqtincha bloklanadi. Bir foydalanuvchi — bitta chat. Parol almashtirilsa, admin parolni tiklasa yoki hisob bloklansa, Telegram ulanishi avtomatik uziladi. Profil sahifasida «Uzish» tugmasi bor.

**Rollar bo'yicha menyu (hammasi veb bilan bir xil ma'lumotlar va ruxsatlar bilan ishlaydi):**
- Talaba: 📝 Navbat olish (bo'lim → murojaat turi → xodim → sana → vaqt), 📋 Mening navbatlarim (bekor qilish), ⏰ Eslatmalarim, 🔔 Bildirishnomalar.
- Xodim / dekanat / tyutor / o'qituvchi: 📅 Bugungi navbatlar, ⏳ Kutilayotganlar — tasdiqlash, qabul qilindi, kelmadi, rad etish/bekor qilish (sabab yoziladi), talabaga javob yozish. Ko'rish doirasi vebdagidek (xodim — o'zining, dekanat — fakultet doirasi).
- Administrator: hammasini ko'radi va boshqaradi, 📊 Statistika.

**Xabarlar:** navbat olindi / tasdiqlandi / rad / bekor / javob / eslatma — saytdagi 🔔 ga ham, Telegramga ham keladi (outbox ishchisi har 3 soniyada yuboradi). Yangi navbatda xodimga ham xabar boradi. Telegram ulanmagan foydalanuvchiga faqat saytda ko'rinadi. Xato bo'lsa qayta uriniladi (5 martagacha), 429 da Telegram aytgan muddat kutiladi, botni bloklagan foydalanuvchining ulanishi uziladi.

**Render:** bot jarayon ichida ishlaydi. Faqat BITTA instans pollingni oladi (PostgreSQL advisory lock). Free tarifda servis uxlasa bot ham to'xtaydi — cron-job.org dan har 5 daqiqada `/healthz` va `POST /internal/cron/telegram` (header `X-Cron-Secret`) ni chaqiring yoki pullik tarifdan foydalaning.

### 5.2 Eslatmalarim (kalendar) va xabar yuborish

**Foydalanuvchi (hamma rol): `/eslatmalarim`** — oy kalendari: kunni tanlang, soatni belgilang, matn yozing — o'sha vaqtda (Toshkent) saytda va Telegramda eslatma keladi. Kalendarda eslatmalar soni va navbat kunlari ko'rinadi. Botda ham: ⏰ Eslatmalarim → ➕ (masalan: `ertaga 09:00`, `25.11 14:30`).

**3 daraja:**
| Daraja | Qanday ishlaydi |
|---|---|
| 🔔 Oddiy | Bir marta eslatadi |
| ⚠️ Zarur | O'qimasangiz 30 daqiqadan keyin bir marta takrorlaydi; Telegramda «Ko'rdim» tugmasi |
| 🚨 Majburiy | «Tushundim» bosilmaguncha har 15 daqiqada takrorlaydi (8 martagacha), saytning tepasida qizil banner turadi, Telegramda «Tushundim» tugmasi |

**Administrator: `/admin/xabarlar`** — xabarni kimga yuborishni tanlaydi: Talabalar (fakultet / guruh / kurs bo'yicha toraytirish mumkin), Tyutorlar, Dekanat, O'qituvchilar, Bo'lim xodimlari, Rektorat, Administratorlar va alohida foydalanuvchilar (login bo'yicha). Har bir guruhga alohida-alohida xabar yuborish uchun har safar kerakli guruhni belgilab yuboring. Hozir yoki belgilangan vaqtda (rejalashtirish, bekor qilish mumkin). Tafsilot sahifasida kimga yetkazilgani va kim «Tushundim» bosgani ko'rinadi. Boshqalarga xabar yuborish faqat administratorda (dekanat/tyutor/talaba — 403).

**Rektorat:** Bo'limlar sahifasida turi «Rektorat» bo'lgan bo'lim yarating va rektor/xodimlarni (rol «Bo'lim xodimi») shu bo'limga biriktiring — «Rektorat» auditoriyasi shularga boradi.

**Texnik:** `eslatma_xabar` va `eslatma_xabar_qabul` jadvallari (migratsiya `005`, nomlari `006` da noyob qilingan — boshqa loyiha jadvallari bilan to'qnashmaydi), har kishiga bir eslatma bir marta (UNIQUE), yuborish `FOR UPDATE SKIP LOCKED`, restartdan keyin ham davom etadi. Vaqt aniqligi ±1 daqiqa (scheduler `ESLATMA_INTERVAL_SEC`).

## 6. Testlar

```bash
# test bazasi kerak (alohida!)
set TEST_DATABASE_URL=postgres://user:pass@localhost:5432/dekanat_test   # macOS/Linux: export ...
npm test        # 105 ta test: RBAC, CSRF, sessiya, parallel bron, biznes-qoidalar, eslatmalar
npm run lint
```
⚠️ Testlar `TEST_DATABASE_URL` dagi bazani **tozalab** qayta yaratadi — hech qachon ishchi bazani bermang.

## 7. Tuzilma

```
src/
  server.js, app.js          # ishga tushirish, middleware zanjiri (helmet, sessiya, CSRF)
  config/env.js              # .env ni zod bilan tekshirish
  db/  pool.js, migrate.js, seed.js, migrations/001_init.sql … 005_eslatma_xabarlar.sql
  middleware/ auth.js        # har so'rovda foydalanuvchini bazadan yuklash
              rbac.js        # barcha ruxsatlar shu yerda (4.2-matritsa)
  lib/        scope.js (fakultet doirasi), time.js (Toshkent vaqti), audit.js, settings.js, hbs.js
  modules/
    auth, profile, home      # kirish, profil, rolga mos bosh sahifa/panel
    users, guruhlar          # foydalanuvchilar (6 rol), guruhlar
    bolimlar, murojaat       # tashkiliy tuzilma, murojaat turlari
    qabul/                   # shablonlar, istisnolar, bayramlar, haftalik jadval
    navbat/  slots.js        # bo'sh slotlarni hisoblash
             booking.js      # band qilish (FOR UPDATE + unique indekslar)
             status.js       # holatlar mashinasi, ommaviy bekor qilish, avto-"kelmadi"
             notify.js       # bildirishnoma yozish (ilova ichida + outbox)
    bildirishnoma/           # /bildirishnomalar sahifasi, o'qilgan belgilash
    telegram/ api.js, bot.js, outbox.js, index.js   # bot (login, menyular), xabar yetkazish, polling
    eslatmalarim/ service.js, routes.js, vaqt.js    # kalendar-eslatmalar, 3 daraja, admin xabarlari
    eslatma/  service.js    # reminder_jobs: rejalashtirish, yuborish, scheduler
              routes.js     # /admin/eslatmalar (tarix, xatolar)
    tyutor, admin, cron
  views/                     # .hbs shablonlar
public/                      # css, js (htmx), favicon
tests/                       # node:test + supertest
```

## 8. Nima qilindi (TZ bo'yicha)

- **Faza 1:** K-01 (dekanat endi admin bera olmaydi), K-02 (bloklash darhol), K-03 (sessiya Postgres'da), K-04 CSRF, K-05 `trust proxy`/secure cookie, K-06 login limit, K-07 helmet+CSP, K-10 versiyalangan migratsiyalar, K-11 o'zini/oxirgi adminni himoya, K-13 login registri, K-14 TIMESTAMPTZ + Toshkent vaqti, K-15 sahifalash, K-16 xavfsiz redirect, K-17 doimiy vaqtli login, K-22 telefon formati, K-24 audit.
- **Faza 2:** 6 rol, bo'limlar daraxti (sikl taqiqi), xodim ↔ bo'lim (bitta asosiy), guruhlar (T-07), tyutor guruhlari, murojaat turlari, dekanat uchun fakultet doirasi.
- **Faza 3:** cheksiz haftalik shablonlar (slot/jonli rejim, sig'im hisoblagichi, ustma-ust tushish taqiqi), istisnolar (sana oralig'i, oldindan ko'rish), bayramlar, haftalik jadval.
- **Faza 4:** 5 qadamli talaba ustasi, chipta, mening navbatlarim, bekor qilish, xodim paneli (htmx), holatlar mashinasi + tarix, BR-01…BR-21, avto-"kelmadi".

## 9. Keyingi fazalar (hali yo'q)

Faza 5 — Telegram bot (outbox jadvali va ulash tokenlari tayyor) · Faza 6 — Excel import/eksport, hisobotlar, TV ekran · Faza 7 — E2E, yuk sinovi, UAT.
TZ'dagi ochiq savollar (Q1–Q24) bo'yicha standart taxminlar qabul qilingan; BR-22 ("talaba faqat o'z fakulteti dekanatiga") yoqilmagan — talabaga o'z fakulteti bo'limlari ro'yxat boshida ko'rsatiladi.

## 5. Xabar va eslatma yuborish (kimga yuborish)

**Menyu → ✉️ Xabar yuborish** (`/xabarlar`) — administrator, dekanat va tyutor uchun. Talaba/o'qituvchi/xodim boshqalarga yubora olmaydi.

| Kimga | Admin | Dekanat (dekan/zamdekan) | Tyutor |
|---|---|---|---|
| Hammaga | barcha foydalanuvchilar | faqat o'z fakulteti | — |
| Faqat talabalar (fakultet/kurs/guruh filtri bilan) | ha | o'z fakulteti | faqat o'z guruhlari |
| Bitta yoki bir nechta aniq odam (ism/login bo'yicha qidiruv) | ha | o'z fakulteti | o'z guruhlari talabalari |
| Faqat dekan / faqat zamdekan | ha | o'z fakulteti | — |
| Butun dekanat, tyutorlar, o'qituvchilar, xodimlar | ha | o'z fakulteti | — |
| Rektorat, administratorlar | ha | — | — |

- Doira **serverda** majburlanadi (`eslatmalarim/service.js → cheklash()`): forma qo'lda o'zgartirilsa ham begona fakultet/guruhga yuborib bo'lmaydi.
- **Dekan / zamdekan** `dekanat_user_info.lavozim` yoki `xodim_bolim.lavozim` matni bo'yicha aniqlanadi: «Dekan» (yoki «Fakultet dekani») — dekan; tarkibida «o'rinbosar» yoki «zamdekan» bor — zamdekan. Foydalanuvchi formasida lavozim shunday yozilgan bo'lishi kerak.
- Xabar oxiriga yuboruvchining ismi va lavozimi avtomatik qo'shiladi («— Rahimov A., Dekan»), shuning uchun talaba kim chaqirayotganini ko'radi (saytda va Telegramda).
- «Menga ham nusxa yuborilsin» — yuboruvchining o'ziga ham keladi.
- Foydalanuvchi kartasidagi «✉️ Xabar yuborish» tugmasi shu odamni oldindan tanlab beradi.
- **O'ziga eslatma** — avvalgidek `⏰ Eslatmalarim` (kalendar) yoki Telegram bot orqali.
- Daraja: oddiy / zarur (30 daqiqada takror) / majburiy («Tushundim»gacha har 15 daqiqada). Hozir yuborish yoki vaqt belgilash mumkin.
- Eski `/admin/xabarlar` sahifalari administrator uchun ishlashda davom etadi.
# mening-saytim
# mening-saytim
