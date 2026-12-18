# Volontyorlik plagin

Admin yoki dekanat volontyorlik tadbirini yaratadi; talabalar ochiq tadbirlarni ko'rib, ixtiyoriy bron qiladi. Bronlar limiti PostgreSQL tranzaksiyasi va `FOR UPDATE` orqali atomar nazorat qilinadi.

## Rollar
- `admin`: barcha fakultetlar bo'yicha tadbir yaratish va boshqarish.
- `dekanat`: faqat o'z fakulteti uchun tadbir yaratish va o'z fakulteti tadbirlarini boshqarish.
- `student`: o'z fakultetiga yoki barcha fakultetlarga ochiq e'lon qilingan tadbirlarni ko'rish, bron qilish va o'z bronini bekor qilish.

## Marshrutlar

Talaba:
- `GET /volontyorlik`
- `GET /volontyorlik/:id`
- `POST /volontyorlik/:id/bron`
- `GET /volontyorlik/bronlarim`
- `POST /volontyorlik/bron/:id/bekor`

Admin/dekanat:
- `GET /admin/volontyorlik`
- `GET /admin/volontyorlik/yangi`
- `POST /admin/volontyorlik`
- `GET /admin/volontyorlik/:id`
- `POST /admin/volontyorlik/:id/status`
- `GET /admin/volontyorlik/:id/bronlar`
- `GET /admin/volontyorlik/:id/export`

## Jadvallar
- `volontyorlik_tadbirlar`
- `volontyorlik_bronlar`

Barcha indekslar `ix_volontyorlik_` yoki `ux_volontyorlik_` prefiksidan foydalanadi. Asosiy jadvallarga o'zgartirish kiritilmaydi.

## Migratsiya
`migrations/001_init.sql` ni loyiha migratsiya mexanizmi orqali bir marta bajaring. Migratsiya `users` va `bolimlar` jadvallari mavjud bo'lishini talab qiladi.

## Muhim integratsiya cheklovi — arxivda aniqlangan
Yuborilgan `dekanat-app-v2.zip` ichida `src/plugins/` papkasi, `_namuna` plagin, plugin discovery/loader, plugin view lookup, plugin static mount va `plugins:check` skripti mavjud emas. Shuningdek `src/app.js` hozir modullarni qo'lda `app.use(require(...))` orqali ulaydi. Shu sababli ushbu plagin fayllari tayyor bo'lsa-da, ZIP holatidagi ilovaga o'z-o'zidan ulanmaydi.

Loyihaning belgilangan qoidalarini buzmaslik uchun asosiy fayllar o'zgartirilmadi. Birlashtirishdan oldin asosiy ilovada quyidagi integratsiya imkoniyatlari bo'lishi kerak:
1. `src/plugins/` dan `index.js` manifestlarni topib, `router` ni `app.use()` bilan ulash.
2. Plugin `views` papkalarini Handlebars view lookup path'iga qo'shish.
3. `/p/volontyorlik` uchun plugin `public/` papkasini static mount qilish.
4. Plugin migrations fayllarini bir martalik, tranzaksion migratsiya sifatida ishga tushirish.
5. `nav` manifestlarini layout menyusiga qo'shish.

## Asosiy kodga takliflar
- Plugin loader/view/static/migration discovery qo'shish — hozirgi arxivda mavjud emas.
- `nav` manifestidagi havolalarni layout menyusiga render qilish.
- `plugins:check` va `npm test` ichida plugin testlarini avtomatik tekshirish.

## Xavfsizlik va biznes qoidalari
- Har bir POST uchun CSRF token ishlatiladi.
- SQL so'rovlari parametrli.
- Talaba faqat o'z bronlarini ko'radi va bekor qiladi.
- Dekanat doirasi `userScope()` orqali tekshiriladi.
- Bir talaba bitta tadbirga faqat bitta faol bron bera oladi.
- Limit tekshiruvi tadbir qatorini `FOR UPDATE` bilan qulflagan tranzaksiya ichida bajariladi.
- Audit amallari `volontyorlik.*` prefiksi bilan yoziladi.
- Sana/vaqtlar Toshkent vaqtiga mos ravishda tekshiriladi.

## Test
`node --test src/plugins/volontyorlik/tests/*.test.js`

To'liq HTTP/database integratsion testlari plugin loader loyihaga qo'shilgandan keyin bajarilishi kerak.
