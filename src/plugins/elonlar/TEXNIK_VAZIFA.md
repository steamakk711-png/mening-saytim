# MUKAMMAL TEXNIK VAZIFA (ТЗ)
## Dekanat App v2 — "E'lonlar va Xabarnomalar" Moduli (Mustaqil Plagin)

---

### Hujjat metama'lumotlari:
- **Loyiha nomi:** Dekanat App v2 (Elektron qabul va navbat tizimi)
- **Modul nomi:** `elonlar` (Mustaqil plagin)
- **Talaba / Mas'ul:** Sultonov
- **Loyiha rahbari / O'qituvchi:** Dilshodbek Dedaxojayev
- **Asos:** Taqdimot topshirig'i (`++ Sultonov - E'lonlar`) va `TALABA_PROMPT.md` yo'riqnomasi
- **Versiya:** 2.0 (Yangilangan — Kalendar eksporti, Countdown va O'qilganlik monitoringi bilan)
- **Holati:** Tasdiqlangan / Ishlab chiqilgan va sinovdan o'tgan

---

## 1. Kirish va Loyiha Maqsadi

### 1.1. Loyiha haqida umumiy ma'lumot
**Dekanat App v2** — oliy ta'lim muassasalarida talabalar, dekanat xodimlari, kafedra o'qituvchilari va tyutorlar o'rtasidagi ma'muriy munosabatlarni, qabul jadvalini hamda navbat tizimini avtomatlashtiruvchi platformadir.

Loyiha modulli arxitektura asosida qurilgan bo'lib, har bir talaba o'z modulini asosiy yadroga (`src/app.js`, `src/modules/*`) teginmagan holda mustaqil plagin (`src/plugins/<modul_nomi>/`) sifatida ishlab chiqadi.

### 1.2. Modulning maqsadi
Sultonovga biriktirilgan **"E'lonlar"** (`elonlar`) plaginining maqsadi — universitet ma'muriyati, dekanatlar va kafedralar tomonidan talabalar hamda xodimlarga yo'naltirilgan rasmiy xabarlarni tezkor yetkazish, imtihon jadvallarini boshqarish va taqvimga ulash, favqulodda ogohlantirishlar berish hamda har bir talabaning xabarlardan xabardorlik (o'qilganlik) holatini monitoring qilishdan iborat.

---

## 2. Asosiy Yo'nalishlar (Topshiriq Tahlili)

O'qituvchi taqdimotiga asosan modul quyidagi 4 ta asosiy blokdan iborat va kengaytirilgan imkoniyatlar bilan boyitilgan:

```
┌───────────────────────────────────────────────────────────────────────────────┐
│                           ++ SULTONOV - E'LONLAR                              │
├──────────────────────────┬────────────────────────────────────────────────────┤
│ 1. Universitet           │ Barcha talaba va xodimlarga mo'ljallangan umumiy   │
│    yangiliklari          │ rasmiy xabarlar (Faqat Administrator boshqaradi)   │
├──────────────────────────┼────────────────────────────────────────────────────┤
│ 2. Imtihon sanalari      │ Oraliq, yakuniy va qayta topshirishlar jadvali     │
│    (+ Kalendar & Taymer) │ + .ics (Google/Apple Calendar) yuklash             │
│                          │ + "Bugun!", "Ertaga", "N kun qoldi" taymeri        │
├──────────────────────────┼────────────────────────────────────────────────────┤
│ 3. Dekanat xabarlari     │ Aniq fakultet yoki guruhlarga yo'naltirilgan       │
│    (+ Qamrov nazorati)   │ buyruqlar, stipendiya va tashkiliy ko'rsatmalar    │
├──────────────────────────┼────────────────────────────────────────────────────┤
│ 4. Muhim ogohlantirishlar│ Bosh sahifada yorqin banner shaklida qadalgan      │
│    (+ O'qilganlik tahlili│ + Talaba uchun bir marta bosishda "✓ O'qidim"      │
│       va Progress Bar)   │ + Dekanat uchun: "Kimlar o'qidi / Kimlar o'qimadi" │
└──────────────────────────┴────────────────────────────────────────────────────┘
```

### 2.1. Funksional yo'nalishlar tavsifi:

1. **Universitet yangiliklari (`yangilik`):**
   - O'quv yili jarayonlari, rektorat farmoyishlari, stipendiya tanlovlari, ilmiy konferensiyalar.
   - Auditoriya: Barcha foydalanuvchilar (student, xodim, o'qituvchi, dekanat, admin).
   - Huquq: Faqat `admin` roli yaratadi va tahrirlaydi.

2. **Imtihon sanalari (`imtihon`):**
   - Nazorat turlari (Oraliq, Yakuniy, Qayta topshirish).
   - Fan nomi, o'tkazilish sanasi, boshlanish va tugash vaqti, bino/xona raqami, mas'ul o'qituvchi.
   - **Google & Apple Calendar (.ics) integratsiyasi:** Talaba bir marta bosish orqali imtihon sanasini barcha parametrlari bilan o'z smartfoni kalendariga yuklab oladi.
   - **Muddat taymeri (Countdown):** Imtihongacha qolgan vaqt avtomatik hisoblanib, lentada *"Bugun!"*, *"Ertaga"*, *"4 kun qoldi"* yoki *"O'tgan"* nishonchasi bilan ko'rinadi.
   - Huquq: `admin` va o'z fakulteti doirasida `dekanat`.

3. **Dekanat xabarlari (`dekanat`):**
   - Fakultet, kurs yoki guruh talabalariga qaratilgan dars jadvali o'zgarishi, qarzdorliklar, TTJ (yotoqxona) va ma'muriy topshiriqlar.
   - Huquq: `dekanat` xodimi faqat o'z fakulteti doirasida (`userScope`).

4. **Muhim ogohlantirishlar va O'qilganlik nazorati (`muhim` / `shoshilinch`):**
   - Yuqoriga mustahkamlangan (`is_pinned`) banner kartasi ko'rinishida doimiy chiqib turadi.
   - **Talaba uchun "✓ O'qidim" tugmasi:** E'lon ochilganda avtomatik o'qilgan deb qayd etiladi. Shuningdek, talaba lentaning o'zida htmx orqali sahifa yangilanmasdan "✓ O'qidim" tugmasini bosishi mumkin.
   - **Dekanat uchun monitoring va Progress Bar:** Guruh talabalarining necha foizi xabar bilan tanishgani (`Progress bar: 85%`), o'qigan talabalar ro'yxati (F.I.SH., vaqti) va hali o'qimagan talabalar ro'yxati (F.I.SH., telefon raqami) ko'rinadi.

---

## 3. Foydalanuvchilar va Rollar Matritsasi (RBAC & Scope)

Dekanat App tizimida mavjud 6 ta rolga muvofiq ruxsatlar taqsimoti:

| Amal / Funksiya | Talaba (`student`) | O'qituvchi / Xodim (`teacher`, `xodim`) | Tyutor (`tyutor`) | Dekanat (`dekanat`) | Administrator (`admin`) |
|---|:---:|:---:|:---:|:---:|:---:|
| E'lonlar lentasini ko'rish | Ha (o'ziga tegishlilarini) | Ha | Ha | Ha | Ha |
| Imtihon jadvallarini ko'rish | O'z guruhi/kursi | Ha | O'z guruhlari | O'z fakulteti | Barchasi |
| Imtihonni kalendarga yuklash (.ics) | **Ha** | **Ha** | **Ha** | **Ha** | **Ha** |
| E'lonni "O'qidim" deb belgilash | **Ha** (Avto + htmx) | Ha | Ha | Ha | Ha |
| Universitet yangiligi chop etish | Yo'q | Yo'q | Yo'q | Yo'q | **Ha** |
| Dekanat xabari chop etish | Yo'q | Yo'q | Yo'q | **Ha** (o'z fakultetiga) | **Ha** |
| Imtihon jadvalini kiritish | Yo'q | Yo'q | Yo'q | **Ha** (o'z fakultetiga) | **Ha** |
| Yuqoriga qadash (pin/unpin) | Yo'q | Yo'q | Yo'q | **Ha** (o'z fakultetiga) | **Ha** |
| Tanishish tahlili (Kim o'qidi/o'qimadi) | Yo'q | Yo'q | Yo'q | **Ha** (o'z fakultetiga) | **Ha** |
| E'lonni tahrirlash / o'chirish | Yo'q | Yo'q | Yo'q | Faqat o'zinikini | Barchasini |

> [!IMPORTANT]
> **Fakultet doirasi (Scope Isolation):**
> `dekanat` roli xodimi boshqa fakultet talabalariga e'lon yoki imtihon biriktira olmaydi. Ruxsat `userScope(req.user, req)` funksiyasi orqali qat'iy nazorat qilinadi.

---

## 4. Ma'lumotlar Bazasi Sxemasi (Database Architecture)

Plagin qoidalariga binoan barcha jadvallar `elonlar_` prefiksi bilan yuritiladi. Asosiy jadvallar o'zgartirilmaydi, faqat `REFERENCES` orqali bog'lanadi.

```mermaid
erDiagram
    users ||--o{ elonlar_xabarlar : "muallif (xodim_id)"
    bolimlar ||--o{ elonlar_xabarlar : "fakultet (fakultet_id)"
    guruhlar ||--o{ elonlar_xabarlar : "guruh (guruh_id)"
    elonlar_xabarlar ||--o{ elonlar_imtihonlar : "imtihon_tafsiloti"
    elonlar_xabarlar ||--o{ elonlar_oqilganlar : "oqiganlar"
    users ||--o{ elonlar_oqilganlar : "talaba (user_id)"

    elonlar_xabarlar {
        bigserial id PK
        varchar_200 sarlavha
        text qisqa_mazmun
        text toliq_matn
        varchar_20 kategoriya "yangilik | imtihon | dekanat | muhim"
        varchar_20 daraja "oddiy | muhim | shoshilinch"
        bigint fakultet_id FK "bolimlar.id (fakultet)"
        bigint guruh_id FK "guruhlar.id"
        smallint kurs "1..6"
        bigint muallif_id FK "users.id"
        boolean is_pinned "Bannerda ko'rsatish"
        date amal_muddati "Amal qilish muddati"
        boolean status "Faol / Nofaol"
        integer korishlar_soni
        timestamptz created_at
        timestamptz updated_at
    }

    elonlar_imtihonlar {
        bigserial id PK
        bigint elon_id FK "elonlar_xabarlar.id ON DELETE CASCADE"
        varchar_150 fan_nomi
        varchar_50 nazorat_turi "oraliq | yakuniy | qayta"
        date imtihon_sanasi
        time boshlanish_vaqti
        time tugash_vaqti
        varchar_50 bino_xona
        bigint masul_xodim_id FK "users.id"
    }

    elonlar_oqilganlar {
        bigint user_id PK, FK "users.id"
        bigint elon_id PK, FK "elonlar_xabarlar.id ON DELETE CASCADE"
        timestamptz oqilgan_vaqt
    }
```

### 4.1. Migratsiya fayli: `migrations/001_init.sql`

```sql
CREATE TABLE IF NOT EXISTS elonlar_xabarlar (
  id              BIGSERIAL PRIMARY KEY,
  sarlavha        VARCHAR(200) NOT NULL,
  qisqa_mazmun    TEXT,
  toliq_matn      TEXT NOT NULL,
  kategoriya      VARCHAR(20) NOT NULL CHECK (kategoriya IN ('yangilik', 'imtihon', 'dekanat', 'muhim')),
  daraja          VARCHAR(20) NOT NULL DEFAULT 'oddiy' CHECK (daraja IN ('oddiy', 'muhim', 'shoshilinch')),
  fakultet_id     BIGINT REFERENCES bolimlar(id) ON DELETE SET NULL,
  guruh_id        BIGINT REFERENCES guruhlar(id) ON DELETE SET NULL,
  kurs            SMALLINT CHECK (kurs BETWEEN 1 AND 6),
  muallif_id      BIGINT NOT NULL REFERENCES users(id),
  is_pinned       BOOLEAN NOT NULL DEFAULT FALSE,
  amal_muddati    DATE,
  status          BOOLEAN NOT NULL DEFAULT TRUE,
  korishlar_soni  INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS elonlar_imtihonlar (
  id               BIGSERIAL PRIMARY KEY,
  elon_id          BIGINT NOT NULL REFERENCES elonlar_xabarlar(id) ON DELETE CASCADE,
  fan_nomi         VARCHAR(150) NOT NULL,
  nazorat_turi     VARCHAR(50) NOT NULL DEFAULT 'yakuniy' CHECK (nazorat_turi IN ('oraliq', 'yakuniy', 'qayta')),
  imtihon_sanasi   DATE NOT NULL,
  boshlanish_vaqti TIME NOT NULL,
  tugash_vaqti     TIME,
  bino_xona        VARCHAR(50) NOT NULL,
  masul_xodim_id   BIGINT REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS elonlar_oqilganlar (
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  elon_id       BIGINT NOT NULL REFERENCES elonlar_xabarlar(id) ON DELETE CASCADE,
  oqilgan_vaqt  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, elon_id)
);

CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_kategoriya ON elonlar_xabarlar (kategoriya);
CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_fakultet ON elonlar_xabarlar (fakultet_id);
CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_guruh ON elonlar_xabarlar (guruh_id);
CREATE INDEX IF NOT EXISTS ix_elonlar_xabarlar_status_created ON elonlar_xabarlar (status, is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_elonlar_imtihonlar_elon ON elonlar_imtihonlar (elon_id);
CREATE INDEX IF NOT EXISTS ix_elonlar_imtihonlar_sana ON elonlar_imtihonlar (imtihon_sanasi);
CREATE INDEX IF NOT EXISTS ix_elonlar_oqilganlar_user ON elonlar_oqilganlar (user_id);
```

---

## 5. Plagin Arxitekturasi va Fayl Joylashuvi

Butun kod faqat bitta mustaqil papka ichida joylashgan:

```
src/plugins/elonlar/
├── index.js                      # Plagin eksporti: { name, title, router, nav }
├── routes.js                     # 15 ta Express marshruti
├── service.js                    # Biznes mantiq, hisob-kitoblar, .ics generator, DB
├── README.md                     # Hujjatlar va o'qituvchiga takliflar
├── migrations/
│   └── 001_init.sql              # Jadvallar va indekslar
├── views/elonlar/
│   ├── index.hbs                 # E'lonlar lentasi, filtrlar, banner, "O'qidim" tugmasi
│   ├── show.hbs                  # E'lon tafsiloti, imtihon bloki, .ics yuklash
│   ├── imtihonlar.hbs            # Imtihon sanalari jadvali (table.stack, taymer, .ics)
│   ├── oqiganlar.hbs             # Dekanat monitoringi (progress bar, kim o'qidi/o'qimadi)
│   ├── admin-list.hbs            # Boshqaruv jadvali va statistik ko'rsatkichlar
│   └── form.hbs                  # E'lon va imtihon yaratish/tahrirlash formasi
├── public/
│   ├── css/elonlar.css           # Banner va qadalgan e'lonlar stillari
│   └── js/elonlar.js             # Klient skripti (CSP-safe)
└── tests/
    └── elonlar.test.js           # 8 ta avtomatlashtirilgan integratsion test
```

---

## 6. Marshrutlar (Routes) va URL Arxitekturasi

| Metod | URL | Ruxsat (Rollar) | Vazifasi |
|---|---|---|---|
| `GET` | `/elonlar` | Barcha kirganlar | E'lonlar lentasi (tablar, qidiruv, banner, "O'qidim" tugmasi) |
| `GET` | `/elonlar/imtihonlar` | Barcha kirganlar | Imtihon sanalari jadvali (muddat taymeri va .ics eksporti bilan) |
| `GET` | `/elonlar/:id/kalendar.ics` | Barcha kirganlar | Imtihonni shaxsiy kalendarga yuklab olish (.ics format) |
| `GET` | `/elonlar/muhim` | Barcha kirganlar | Muhim va shoshilinch ogohlantirishlar ro'yxati |
| `GET` | `/elonlar/:id` | Barcha kirganlar | E'lonning to'liq matni (talaba ochganda avto-o'qiladi) |
| `POST` | `/elonlar/:id/oqildi` | `student` | E'lonni "o'qilgan" deb belgilash (htmx orqali) |
| `GET` | `/admin/elonlar` | `admin`, `dekanat` | Boshqaruv monitoringi va statistika |
| `GET` | `/admin/elonlar/:id/oqiganlar` | `admin`, `dekanat` | **Tanishish tahlili** (kimlar o'qidi/o'qimadi, progress bar, telefonlar) |
| `GET` | `/admin/elonlar/yangi` | `admin`, `dekanat` | Yangi e'lon yaratish formasi |
| `POST` | `/admin/elonlar` | `admin`, `dekanat` | Yangi e'lonni saqlash (zod validatsiya, CSRF) |
| `GET` | `/admin/elonlar/:id/tahrirlash` | `admin`, `dekanat` | E'lonni tahrirlash formasi |
| `POST` | `/admin/elonlar/:id` | `admin`, `dekanat` | O'zgartirishlarni saqlash |
| `POST` | `/admin/elonlar/:id/pin` | `admin`, `dekanat` | Yuqoriga qadash (pin/unpin) holatini almashtirish |
| `POST` | `/admin/elonlar/:id/status` | `admin`, `dekanat` | Faol / nofaol holatni almashtirish |
| `POST` | `/admin/elonlar/:id/ochirish` | `admin`, `dekanat` | E'lonni o'chirish (auditga qayd qilinadi) |

---

## 7. Foydalanuvchi Interfeysi (UI/UX) va Maxsus Komponentlar

Barcha sahifalar Dekanat App dizayn tizimiga (`public/css/app.css`) to'liq mos keladi va 390px mobil ekranga moslashgan.

1. **E'lonlar lentasi (`/elonlar`):**
   - **Kategoriya tablari:** Barchasi | Universitet yangiliklari | Imtihon sanalari | Dekanat xabarlari | Muhim.
   - **Shoshilinch banner:** Qizil va sariq alert kartalari, unda "✓ Tanishdim" tezkor tugmasi mavjud.
   - **Kartochkalar:** Kategoriya va daraja badge'lari, muallif, sana, ko'rishlar soni va imtihon bo'lsa taymer ko'rsatkichi.
   - **Tezkor "✓ O'qidim" tugmasi:** Talaba bitta bosishda kartochkani o'qilgan deb belgilaydi (htmx orqali).

2. **Imtihon sanalari kalendari (`/elonlar/imtihonlar`):**
   - Sana, guruh va fakultet bo'yicha dinamik filtrlash.
   - `table.stack` jadvali: Fan nomi, Nazorat turi, Sana va vaqt, **Qolgan muddat taymeri**, Bino/xona, Mas'ul o'qituvchi.
   - Har bir satrda **"📅 .ics"** yuklash tugmasi.

3. **E'lon tafsiloti (`/elonlar/:id`):**
   - Fan va imtihon parametrlari alohida ajratilgan info-kartada ko'rsatiladi.
   - **"📅 Shaxsiy kalendarga saqlash (.ics)"** yirik tugmasi.
   - Talaba ochganda status avtomatik `✓ O'qilgan` ga aylanadi.
   - Dekanat uchun: "📊 Tanishish monitoringi" tugmasi.

4. **Tanishish monitoringi (`/admin/elonlar/:id/oqiganlar`):**
   - **Statistika kartalari:** Jami talabalar, Tanishganlar, Hali o'qimaganlar, Foiz.
   - **Vizual Progress Bar:** Yashil chiziq shaklida qamrov foizini aks ettiradi (`85%`).
   - **⚠️ Hali o'qimaganlar jadvali:** F.I.SH., Guruh va Telefon raqami (`tel:+998...`).
   - **✓ Tanishganlar jadvali:** F.I.SH., Guruh va tanishgan aniq sana/vaqt.

---

## 8. Xavfsizlik va Texnik Qoidalar

1. **SQL Injection himoyasi:** Barcha so'rovlar faqat parametrli `$1, $2, ...` shaklida.
2. **CSRF himoyasi:** Barcha formalarda `{{> csrf}}` partial'i mavjud, htmx chaqiruvlari avtomatik token bilan yuboriladi.
3. **CSP muvofiqligi:** Inline `<script>`, `onclick` va `style` atributlaridan foydalanilmagan.
4. **XSS himoyasi:** Barcha Handlebars o'zgaruvchilari faqat `{{ }}` bilan escape qilingan.
5. **Server Tomonda Validatsiya (`zod`):** Barcha kelib tushadigan maydonlar qat'iy tekshiriladi.
6. **Vaqt va Sana:** Hisoblar Toshkent vaqti (`today()`, `nowTime()`) bo'yicha amalga oshiriladi.
7. **Audit jurnali:** Barcha muhim amallar (`elonlar.create`, `elonlar.update`, `elonlar.delete`, `elonlar.pin`, `elonlar.status`) tizim auditiga yoziladi.

---

## 9. Testlash va Sifat Nazorati (QA)

`tests/elonlar.test.js` orqali 8 ta to'liq integratsion test amalga oshirilgan:
- Jadvallar to'g'ri yaratilganligi;
- Talaba e'lon va imtihonlarni ko'ra olishi;
- Talaba boshqaruvga kira olmasligi (`403`);
- Admin universitet yangiligi chiqara olishi;
- Dekanat imtihon sanasini kirita olishi va `.ics` fayl yuklab olinishi;
- Dekanat universitet yangiligini yarata olmasligi (`403`);
- Talaba ochganda avtomatik o'qilgan deb belgilanishi;
- Dekanat o'qiganlar tahlili va monitoringini ko'ra olishi;
- Validatsiya xatolari to'g'ri qaytishi.

**ESLint:** `npm run lint` tekshiruvidan **0 ta xatolik va 0 ta ogohlantirish** bilan o'tgan.

---

## 10. `TALABA_PROMPT.md` uchun "MENING VAZIFAM" Bo'limi

```markdown
## MENING VAZIFAM

- **Modul nomi:** `elonlar`
- **Talaba:** Sultonov
- **Vazifa:** 
  Universitet va fakultet miqyosidagi e'lonlar, rasmiy yangiliklar va imtihon jadvallari tizimi. Modul 4 ta asosiy yo'nalish hamda ilg'or boshqaruv imkoniyatlaridan iborat:
  1. Universitet yangiliklari (barcha talaba va xodimlar uchun umumiy rasmiy yangiliklar);
  2. Imtihon sanalari (oraliq, yakuniy va qayta topshirish sanalari, fani, vaqti, xonasi, mas'ullari ko'rsatilgan jadval + Google/Apple Calendar (.ics) formatida yuklash + muddat taymeri);
  3. Dekanat xabarlari (fakultet va guruhlar doirasidagi dars jadvali, stipendiya va tashkiliy ko'rsatmalar);
  4. Muhim ogohlantirishlar (bosh sahifada yuqoriga qadalgan shoshilinch bannerlar + talaba uchun "✓ O'qidim" tezkor tugmasi + dekanat uchun kimlar o'qidi/o'qimadi monitoringi va progress bar).
- **Kimlar foydalanadi:**
  - `student`: o'ziga tegishli e'lonlarni ko'radi, toifalar bo'yicha filtrlaydi, imtihon sanalarini ko'radi va telefoniga (.ics) yuklab oladi, "✓ O'qidim" deb belgilaydi;
  - `dekanat`: o'z fakulteti bo'yicha dekanat xabarlari, imtihon jadvallari va ogohlantirishlarni kiritadi, qaysi talabalar o'qiganini (progress bar va telefon raqamlari bilan) nazorat qiladi;
  - `admin`: butun universitet yangiliklari va global e'lonlarni boshqaradi;
  - `teacher` / `tyutor` / `xodim`: o'z bo'limi va guruhlariga oid xabarlarni ko'radi.
- **Qanday sahifalar bo'ladi:**
  - `/elonlar` — E'lonlar lentasi (filtrlar, qidiruv, muhim bannerlar, tezkor "O'qidim" tugmasi);
  - `/elonlar/:id` — E'lon tafsiloti (avto-o'qiladi, imtihon tafsiloti, .ics yuklash);
  - `/elonlar/imtihonlar` — Imtihon sanalari jadvali (sana/guruh filtrlari, muddat taymeri);
  - `/elonlar/:id/kalendar.ics` — Imtihonni shaxsiy taqvimga eksport qilish (.ics fayli);
  - `/admin/elonlar` — Boshqaruv paneli va statistik ko'rsatkichlar;
  - `/admin/elonlar/:id/oqiganlar` — Tanishish tahlili (progress bar, tanishgan va tanishmagan talabalar ro'yxati);
  - `/admin/elonlar/yangi` — Yangi e'lon va imtihon parametrlarini kiritish formasi;
  - `/admin/elonlar/:id/tahrirlash` — E'lonni tahrirlash formasi.
- **Qo'shimcha talablar:**
  - Imtihon sanalari uchun maxsus parametrlar (`fan_nomi`, `nazorat_turi`, `sana`, `boshlanish_vaqti`, `bino_xona`);
  - RFC 5545 standartidagi `.ics` kalendar fayllari generatsiyasi;
  - Imtihongacha qolgan vaqt taymeri ("Bugun!", "Ertaga", "N kun qoldi");
  - Talabalar tomonidan o'qilganlik hisobi va Dekanat uchun batafsil tahlil (progress bar va telefon raqamlari);
  - Dekanat xodimlari uchun qat'iy fakultet doirasi (`userScope`);
  - Barcha formalar `{{> csrf}}` bilan himoyalangan, CSP talablariga mos (inline script/style yo'q), 390px mobil ekranlarga to'liq moslashgan.
```
