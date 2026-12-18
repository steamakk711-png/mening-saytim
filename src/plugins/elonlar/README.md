# Dekanat App — "E'lonlar" plagini (`elonlar`)

Ushbu modul **Dekanat App v2** platformasi uchun mustaqil plagin sifatida ishlab chiqilgan bo'lib, universitet va fakultet miqyosidagi rasmiy yangiliklar, imtihon jadvallari, dekanat xabarlari hamda muhim ogohlantirishlarni markazlashgan boshqarish imkonini beradi.

- **Modul nomi:** `elonlar`
- **Talaba:** Sultonov
- **Loyiha rahbari:** Dilshodbek Dedaxojayev

---

## 1. Modul vazifasi va rollar

Modul 4 ta asosiy yo'nalish bo'yicha e'lonlarni boshqaradi:

1. **Universitet yangiliklari (`yangilik`):**
   - Butun universitet talabalari va xodimlariga qaratilgan rasmiy, ilmiy va madaniy yangiliklar.
   - Faqat `admin` roli tomonidan kiritiladi va boshqariladi.

2. **Imtihon sanalari (`imtihon`):**
   - Oraliq, yakuniy nazoratlar va qayta topshirishlar jadvali.
   - Fan nomi, nazorat turi, o'tkazilish sanasi, vaqti, bino/xona va mas'ul xodim ko'rsatiladi.
   - **Qo'shimcha imkoniyatlar:**
     - 📅 **Kalendarga yuklash:** Har bir imtihonni Google Calendar, Apple Calendar yoki Outlook'ka kiritish uchun `.ics` (iCalendar) eksporti.
     - ⏳ **Muddat hisoblagichi (Countdown):** *"Bugun!"*, *"Ertaga"*, *"5 kun qoldi"* nishonchalari.
   - `admin` hamda o'z fakulteti doirasida `dekanat` xodimi tomonidan shakllantiriladi.

3. **Dekanat xabarlari (`dekanat`):**
   - Fakultet talabalari uchun dars jarayoni, buyruqlar, stipendiya va tashkiliy masalalar bo'yicha xabarnomalar.
   - `dekanat` roli tomonidan o'z fakulteti doirasida (`userScope`) kiritiladi.

4. **Muhim ogohlantirishlar (`muhim` / `shoshilinch`):**
   - Favqulodda yoki qat'iy muddatli e'lonlar bo'lib, bosh sahifada yuqoriga mustahkamlangan (`is_pinned`) banner kartasi ko'rinishida doimiy chiqib turadi.
   - **Tanishish va o'qilganlik nazorati:**
     - Talaba kartochkadan yoki tafsilot sahifasidan bitta tugma bilan *"✓ Tanishdim"* deb belgilashi mumkin (avtomatik va htmx bilan).
     - Dekanat va admin har bir e'lon bo'yicha **"Kimlar o'qidi / Kimlar hali o'qimadi"** monitoringini (progress bar va talabalar ro'yxati) ko'ra oladi.

---

## 2. Marshrutlar (Routes)

| Metod | URL | Ruxsat (Rollar) | Vazifasi |
|---|---|---|---|
| `GET` | `/elonlar` | Barcha kirganlar | E'lonlar lentasi (filtrlar, qidiruv, muhim bannerlar, "O'qidim" tugmasi) |
| `GET` | `/elonlar/imtihonlar` | Barcha kirganlar | Imtihon sanalari jadvali (sana, guruh, fakultet filtrlari, .ics eksporti) |
| `GET` | `/elonlar/:id/kalendar.ics` | Barcha kirganlar | Imtihonni shaxsiy kalendarga yuklash (.ics fayl) |
| `GET` | `/elonlar/muhim` | Barcha kirganlar | Muhim va shoshilinch ogohlantirishlar ro'yxati |
| `GET` | `/elonlar/:id` | Barcha kirganlar | E'lonning to'liq matni va tafsiloti (talaba ochganda avto-o'qiladi) |
| `POST` | `/elonlar/:id/oqildi` | `student` | E'lonni "o'qilgan" deb belgilash (htmx orqali) |
| `GET` | `/admin/elonlar` | `admin`, `dekanat` | Boshqaruv monitoringi va statistika |
| `GET` | `/admin/elonlar/:id/oqiganlar` | `admin`, `dekanat` | E'lon bilan tanishish tahlili (kimlar o'qidi/o'qimadi, progress bar) |
| `GET` | `/admin/elonlar/yangi` | `admin`, `dekanat` | Yangi e'lon yaratish formasi |
| `POST` | `/admin/elonlar` | `admin`, `dekanat` | Yangi e'lonni saqlash (zod validatsiya, CSRF) |
| `GET` | `/admin/elonlar/:id/tahrirlash` | `admin`, `dekanat` | E'lonni tahrirlash formasi |
| `POST` | `/admin/elonlar/:id` | `admin`, `dekanat` | O'zgartirishlarni saqlash |
| `POST` | `/admin/elonlar/:id/pin` | `admin`, `dekanat` | Yuqoriga qadash (pin/unpin) holatini almashtirish |
| `POST` | `/admin/elonlar/:id/status` | `admin`, `dekanat` | Faol / nofaol holatni almashtirish |
| `POST` | `/admin/elonlar/:id/ochirish` | `admin`, `dekanat` | E'lonni o'chirish (auditga qayd qilinadi) |

---

## 3. Yaratilgan ma'lumotlar bazasi jadvallari

Barcha jadvallar va indekslar qat'iy nomlash qoidalariga rioya qilingan holda `elonlar_` prefiksi bilan yaratilgan:

1. **`elonlar_xabarlar`:**
   - Asosiy e'lonlar jadvali: `id`, `sarlavha`, `qisqa_mazmun`, `toliq_matn`, `kategoriya`, `daraja`, `fakultet_id`, `guruh_id`, `kurs`, `muallif_id`, `is_pinned`, `amal_muddati`, `status`, `korishlar_soni`, `created_at`, `updated_at`.
   - Bog'lanishlar: `muallif_id REFERENCES users(id)`, `fakultet_id REFERENCES bolimlar(id)`, `guruh_id REFERENCES guruhlar(id)`.

2. **`elonlar_imtihonlar`:**
   - Imtihon sanalarining maxsus parametrlari: `id`, `elon_id` (FK cascade), `fan_nomi`, `nazorat_turi`, `imtihon_sanasi`, `boshlanish_vaqti`, `tugash_vaqti`, `bino_xona`, `masul_xodim_id` (FK users).

3. **`elonlar_oqilganlar`:**
   - Talabalar tomonidan e'lonlarni o'qilganlik jurnali: `user_id` (FK users), `elon_id` (FK cascade), `oqilgan_vaqt`. Composite Primary Key `(user_id, elon_id)`.

---

## 4. Xavfsizlik va standartlar

- **SQL Injection:** Hech qanday string concatenation ishlatilmagan, barcha so'rovlar faqat parametrli `$1, $2, ...` shaklida.
- **CSRF:** Har bir formaga `{{> csrf}}` biriktirilgan, htmx so'rovlari `res.locals.csrfToken` orqali himoyalangan.
- **XSS va CSP:** Shablonlarda faqat xavfsiz `{{ }}` ishlatilgan. Inline `<script>` yoki inline `style="..."` yo'q.
- **Fakultet doirasi (Scope Isolation):** `dekanat` foydalanuvchisi boshqa fakultet talabalariga e'lon bera olmaydi yoki boshqa fakultet e'lonini tahrirlay olmaydi (`userScope(req.user, req)`).
- **Audit jurnali:** `elonlar.create`, `elonlar.update`, `elonlar.delete`, `elonlar.pin`, `elonlar.status` barchasi `audit()` orqali tizim jurnaliga qayd qilinadi.
- **Vaqt va Sana:** Barcha hisoblar Toshkent vaqti (`today()`, `nowTime()`) bo'yicha amalga oshiriladi.
- **Mobil moslashuv:** Sahifalar 390px mobil ekranlarda to'liq moslashuvchan (`table.stack` va `data-l="..."` bilan).

---

## 5. Asosiy kodga takliflar

Ushbu plagin mavjud yadro kodiga hech qanday o'zgartirish kiritmasdan ishlaydi. Loyiha rahbari plaginlarni birlashtirayotganda quyidagi ulanish mexanizmidan foydalanishi tavsiya etiladi:

1. **Avtomatik plagin yuklovchi (`src/lib/plugins.js`):**
   ```javascript
   const fs = require('node:fs');
   const path = require('node:path');

   function loadPlugins(app) {
     const pluginsDir = path.join(__dirname, '../plugins');
     if (!fs.existsSync(pluginsDir)) return [];

     const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
     const loaded = [];

     for (const ent of entries) {
       if (!ent.isDirectory() || ent.name.startsWith('_')) continue;
       const pluginPath = path.join(pluginsDir, ent.name);
       const plugin = require(pluginPath);
       
       // Marshrutlarni ulash
       app.use(plugin.router);

       // View papkasini qo'shish
       const views = app.get('views');
       const pViews = path.join(pluginPath, 'views');
       if (fs.existsSync(pViews)) {
         app.set('views', Array.isArray(views) ? [...views, pViews] : [views, pViews]);
       }

       // Statik fayllarni /p/<nomi> ga ulash
       const pPublic = path.join(pluginPath, 'public');
       if (fs.existsSync(pPublic)) {
         app.use(`/p/${plugin.name}`, express.static(pPublic));
       }

       loaded.push(plugin);
     }
     return loaded;
   }
   ```

2. **Navigatsiya menyusi:**
   `main.hbs` faylida plaginlarning `nav` obyektlarini umumiy navigatsiyaga dinamik qo'shish uchun `res.locals.pluginNav` orqali menyu punktlarini ko'rsatish mumkin.
