# Iqtidorli talabalar plagini

Universitet talabalarining tadbir, olimpiada, sport, ilmiy va ijodiy yutuqlarini ro‘yxatga olish hamda dekanat tomonidan ko‘rib chiqish uchun mustaqil modul.

## Rollar va imkoniyatlar

- `student`: o‘z yutug‘ini kiritadi, ro‘yxatini ko‘radi; faqat `kutilmoqda` holatidagi yozuvini tahrirlaydi.
- `admin`: barcha fakultetlardagi yutuqlarni ko‘radi, tasdiqlaydi yoki rad etadi.
- `dekanat`: `userScope(req.user, req)` orqali aniqlangan o‘z fakulteti doirasidagi yutuqlarni ko‘radi va ko‘rib chiqadi.
- `tyutor`: faqat `tyutor_guruh` orqali biriktirilgan guruhlar talabalarining yutuqlarini ko‘radi.
- `teacher`, `xodim`: `xodim_bolim` orqali fakultetga biriktirilgan talabalar yutuqlarini faqat ko‘rish huquqiga ega.

## Tadbir va taklif yuborish tizimi

`admin` va `dekanat` rollari tadbir/olimpiada yaratadi. Tadbirda nom, tur, sana, boshlanish vaqti, manzil, tashkilotchi, tegishli fakultetlar, ixtiyoriy guruh/yo‘nalish kodlari va kalit so‘zlar kiritiladi.

Takliflar avtomatik ikki bosqichli mezon bilan shakllanadi:

1. **Birinchi navbat — sohaga mos fakultet va guruhlar.** Tanlangan fakultetlarda o‘qiydigan talabalar hamda aniq guruh kodlari ko‘rsatilgan bo‘lsa, shu guruh talabalari taklif oladi.
2. **Keyingi navbat — boshqa fakultetlardagi iqtidorli talabalar.** Tanlangan fakultet/guruhlarga kirmaydigan talabalar orasidan faqat dekanat tasdiqlagan yutuqlar nomi, tavsifi, natijasi yoki tashkilotida tadbir kalit so‘zlari topilganlar taklifga qo‘shiladi.

Har bir taklif `kutilmoqda`, `qabul_qildi` yoki `rad etdi` holatida saqlanadi. Talaba javob berishga majbur emas; qabul qilganlar soni va F.I.Sh. ro‘yxati tashkilotchi sahifasida ko‘rinadi. Talaba taklifni `/iqtidorli_talabalar/takliflar` sahifasida ko‘radi, qabul qilgach sana, vaqt va manzil ham ko‘rsatiladi. Takliflar modul ichidagi shaxsiy inboxda chiqadi; tashqi SMS/Telegram push jo‘natish bu plugin doirasida yo‘q.

**Ma’lumotlar cheklovi:** berilgan asosiy bazada `student_info` faqat guruh va kursni, `guruhlar` esa fakultet bog‘lanishini saqlaydi; alohida ta’lim yo‘nalishi ustuni mavjud emas. Shu sababli yo‘nalish bo‘yicha aniq tanlash uchun tadbir formasida guruh nomi/kodi kiritish maydoni qo‘shildi. Bu asosiy jadvallarni o‘zgartirmaydi.

## Marshrutlar

| Method | URL | Ruxsat | Vazifa |
|---|---|---|---|
| GET | `/iqtidorli_talabalar` | Barcha 6 rol | Talaba uchun o‘z ro‘yxati, xodimlar uchun doiradagi ro‘yxat va statistika |
| GET | `/iqtidorli_talabalar/yangi` | student | Yutuq kiritish formasi |
| POST | `/iqtidorli_talabalar` | student | Yutuq yaratish |
| GET | `/iqtidorli_talabalar/:id` | Doiradagi foydalanuvchi | Tafsilotlar |
| GET | `/iqtidorli_talabalar/:id/tahrirlash` | Egasi student | Kutilayotgan yozuvni tahrirlash formasi |
| POST | `/iqtidorli_talabalar/:id/tahrirlash` | Egasi student | Kutilayotgan yozuvni yangilash |
| POST | `/iqtidorli_talabalar/:id/review` | admin, dekanat | Tasdiqlash yoki rad etish |
| GET | `/iqtidorli_talabalar/tadbirlar` | admin, dekanat | Tadbirlar va takliflar statistikasi |
| GET/POST | `/iqtidorli_talabalar/tadbirlar/yangi`, `/iqtidorli_talabalar/tadbirlar` | admin, dekanat | Tadbir yaratish va avtomatik taklif yuborish |
| GET | `/iqtidorli_talabalar/tadbirlar/:id` | admin, dekanat | Takliflar ro‘yxati va qabul qilganlar soni |
| GET | `/iqtidorli_talabalar/takliflar` | student | Talabaga kelgan takliflar |
| POST | `/iqtidorli_talabalar/takliflar/:id/javob` | student | Ixtiyoriy qabul qilish yoki rad etish |

## Ma’lumotlar modeli

`iqtidorli_talabalar_yutuqlar` jadvali:

- `student_id` — `users(id)` ga FK;
- `turi` — `tadbir`, `olimpiada`, `sport`, `ilmiy`, `ijodiy`, `boshqa`;
- `nomi`, `tavsif`, `daraja`, `tashkilot`, `sana`, `natija`, `dalil_url`;
- `status` — `kutilmoqda`, `tasdiqlandi`, `rad_etildi`;
- `izoh`, `reviewed_by`, `reviewed_at`, `created_at`, `updated_at`.

Qo‘shimcha jadvallar:

- `iqtidorli_talabalar_tadbirlar` — tadbir sanasi, vaqti, manzili, tegishli fakultet/guruhlar va kalit so‘zlar.
- `iqtidorli_talabalar_takliflar` — har bir talaba uchun individual taklif, tavsiya sababi va javob holati.

Asosiy jadvallarga faqat `SELECT` va FK ishlatilgan. Asosiy jadvallarda `INSERT`, `UPDATE`, `DELETE`, `ALTER`, `DROP` bajarilmaydi. Dekanat foydalanuvchisi faqat o‘zi yaratgan tadbirlar va takliflar ro‘yxatini ko‘radi; admin barcha tadbirlarni ko‘radi.

## O‘rnatish / integratsiya

1. `migrations/001_init.sql` va keyin `migrations/002_events_invitations.sql` ni ketma-ket bajaring; har bir migration alohida tranzaksiyada bajariladi.
2. `index.js` dagi `router` ni login middleware'dan keyin Express ilovasiga ulang.
3. Plugin `views` papkasini Handlebars view qidiruv yo‘liga qo‘shing yoki `res.render` uchun plugin view katalogini integratorning view loader'iga kiriting.
4. `nav` obyektini menyu yig‘uvchiga ulang.
5. Agar `public/` ichidagi resurslar ishlatilsa, `/p/iqtidorli_talabalar` prefiksi bilan static mount qiling.

### Muhim integratsiya cheklovi

Berilgan `dekanat-app-v2(1).zip` ichida `src/plugins/` katalogi ham, plugin auto-loader ham mavjud emas. `src/app.js` menyu/router/view/static/migration avtomatik yuklashni bajarmaydi. Foydalanuvchining topshirig‘iga muvofiq ushbu plagin yaratildi, lekin **asosiy loyiha fayllari o‘zgartirilmadi**. Shu sababli modul zip ichida mustaqil plagin sifatida tayyor; uni asosiy ilovada ko‘rsatish uchun integrator yuqoridagi ulash ishlarini bajarishi kerak.

## Dalil / sertifikat

Joriy asosiy loyihada multipart file upload middleware yoki upload paketi yo‘q. Yangi npm dependency qo‘shmaslik sharti sababli plagin sertifikatning HTTPS yoki ichki URL havolasini saqlaydi (`dalil_url`); binary faylni serverga yuklash bu versiyada bajarilmaydi. Keyingi integratsiyada mavjud, xavfsiz upload servisi berilsa, alohida migration bilan file metadata qo‘shish mumkin.

## Test

`node --test src/plugins/iqtidorli_talabalar/tests/*.test.js`

Validator testlari `zod` orqali yutuq ma’lumotlari, tadbir sanasi/vaqti, fakultet ID lari, tadbir turi va review statuslarini tekshiradi.

## Asosiy kodga takliflar

Asosiy kodga hech qanday o‘zgarish kiritilmadi. Integratsiya uchun loyiha egasi quyidagilarni plugin loader darajasida amalga oshirishi kerak:

- `src/plugins/*/index.js` ni topish va routerlarni login middleware'dan keyin mount qilish;
- plugin `views` kataloglarini Handlebars view path'lariga qo‘shish;
- `nav` metama’lumotlarini role bo‘yicha menyuga chiqarish;
- plugin `public` kataloglarini `/p/<plugin-name>` orqali serve qilish;
- plugin migratsiyalarini har bir fayl bo‘yicha tranzaksiyada yuritish.

Bular integratsiya takliflari; ushbu topshiriq doirasida bajarilmadi.
