const test = require('node:test');
const assert = require('node:assert/strict');
const { achievementSchema, reviewSchema } = require('../validators');

test('yutuq: to‘g‘ri ma’lumot qabul qilinadi', () => {
  const result = achievementSchema.safeParse({
    turi: 'olimpiada', nomi: 'Respublika matematika olimpiadasi', daraja: 'respublika',
    sana: '2026-10-20', natija: '1-o‘rin', dalil_url: 'https://example.org/diplom.pdf',
  });
  assert.equal(result.success, true);
});

test('yutuq: noto‘g‘ri tur va qisqa nom rad etiladi', () => {
  const result = achievementSchema.safeParse({ turi: 'unknown', nomi: 'ab', daraja: 'respublika', sana: '2026-10-20' });
  assert.equal(result.success, false);
});

test('yutuq: xavfsiz bo‘lmagan dalil URL rad etiladi', () => {
  const result = achievementSchema.safeParse({ turi: 'sport', nomi: 'Universitet spartakiadasi', daraja: 'universitet', sana: '2026-10-20', dalil_url: 'javascript:alert(1)' });
  assert.equal(result.success, false);
});

test('ko‘rib chiqish: faqat tasdiqlash yoki rad etish mumkin', () => {
  assert.equal(reviewSchema.safeParse({ status: 'tasdiqlandi', izoh: 'Hujjat tekshirildi' }).success, true);
  assert.equal(reviewSchema.safeParse({ status: 'kutilmoqda' }).success, false);
});
