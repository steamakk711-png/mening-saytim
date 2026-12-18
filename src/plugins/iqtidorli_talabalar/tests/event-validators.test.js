const test = require('node:test');
const assert = require('node:assert/strict');
const { eventSchema } = require('../event-validators');

const valid = {
  nomi: 'Dasturlash olimpiadasi', turi: 'olimpiada', sana: '2026-11-20',
  boshlanish_vaqti: '09:30', manzil: '2-bino, 305-xona', fakultet_ids: ['2'],
  guruh_kodlari: 'AT-23, Dasturiy injiniring-22', kalit_sozlar: 'python, algoritm',
};

test('tadbir ma’lumotlari va fakultet ID larini tekshiradi', () => {
  const result = eventSchema.safeParse(valid);
  assert.equal(result.success, true);
  assert.deepEqual(result.data.fakultet_ids, [2]);
});

test('fakultet tanlanmasa taklif yaratishga ruxsat bermaydi', () => {
  const result = eventSchema.safeParse({ ...valid, fakultet_ids: [] });
  assert.equal(result.success, false);
});

test('noto‘g‘ri vaqt va nomaqbul tur rad etiladi', () => {
  assert.equal(eventSchema.safeParse({ ...valid, boshlanish_vaqti: '29:75' }).success, false);
  assert.equal(eventSchema.safeParse({ ...valid, turi: 'random' }).success, false);
  assert.equal(eventSchema.safeParse({ ...valid, sana: '2026-19-45' }).success, false);
});
