# Qo‘shimcha modullar (plugins)

Loyihaga quyidagi mustaqil modullar qo‘shilgan:

- **E’lonlar** (`src/plugins/elonlar`) — e’lonlar, muhim xabarlar va imtihonlar jadvali.
- **Iqtidorli talabalar** (`src/plugins/iqtidorli_talabalar`) — yutuqlarni yuborish va ko‘rib chiqish, tadbirlar hamda shaxsiy takliflar.
- **Xona bron** (`src/plugins/xona_bron`) — xonalarni ko‘rish, bron qilish va bronlarni boshqarish.
- **Volontyorlik** (`src/plugins/volontyorlik`) — volontyorlik tadbirlari va talabalar bronlari.
- **Excel import** (`src/plugins/excel_import`) — Excel shabloni, oldindan tekshirish va ma’lumotlarni import qilish.

## Ishga tushirish

```bash
npm install
cp .env.example .env
# .env ichida DATABASE_URL va SESSION_SECRET qiymatlarini sozlang
npm run migrate
npm run seed
npm run seed:xona   # ixtiyoriy demo xonalar
npm run dev
```

Plugin migratsiyalari `src/plugins/<plugin>/migrations/NNN_*.sql` orqali avtomatik aniqlanadi va alohida `schema_migrations` versiyasi sifatida qayd etiladi. Plugin marshrutlari, ko‘rinishlari, statik fayllari va foydalanuvchi roliga mos menyu havolalari avtomatik ulanadi.

Excel import xizmati `exceljs` paketidan foydalanadi. XLSX fayl 5 MB bilan cheklangan va server diskiga saqlanmaydi. Multipart forma CSRF tekshiruvidan oldin xotirada xavfsiz ajratiladi.

## Eslatma

`.env`, `node_modules` va `.git` kataloglari arxivga kiritilmaydi. Ishlab chiqarish bazasida `npm run seed:xona` ni faqat demo ma’lumotlar zarur bo‘lsa bajaring.
