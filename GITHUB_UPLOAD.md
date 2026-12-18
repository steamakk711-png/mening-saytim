# GitHub'ga joylash

Ushbu arxiv `steamakk711-png/mening-saytim` repozitoriysining mavjud `main` tuzilmasi ustiga qo‘shish uchun tayyorlangan. Avval repozitoriyni klonlang, so‘ng ushbu ZIP ichidagi fayllarni klonlangan papkaga chiqarib, mavjud fayllar bilan birlashtiring. `.env` faylini hech qachon GitHub'ga yubormang; `.env.example` faqat namuna.

```bash
git clone https://github.com/steamakk711-png/mening-saytim.git
cd mening-saytim
# ZIP ichidagi loyiha fayllarini shu papkaga chiqarib, mavjud fayllar bilan birlashtiring
git status
git add .
git commit -m "Integrate university portal plugins"
git push origin main
```

Agar `git push` oldidan masofaviy `main` yangilangan bo‘lsa, avval `git pull --rebase origin main` bajaring va konfliktlarni hal qiling.

## Tekshiruv

- JavaScript sintaksisi va Handlebars shablonlari tekshirilgan.
- DB talab qilmaydigan plugin va multipart testlari muvaffaqiyatli o‘tgan.
- PostgreSQL talab qiladigan to‘liq testlar ushbu muhitda DB serveri mavjud bo‘lmagani sababli bajarilmagan.
