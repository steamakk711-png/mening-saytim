process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgres://postgres@localhost:5544/dekanat_test?host=/tmp';
process.env.DB_SSL ||= 'false';
process.env.SESSION_SECRET ||= 'test-secret-test-secret-test';
process.env.CRON_SECRET ||= 'test-cron';

// Integratsion testlar asosiy ilova plugin loader orqali modulni ulaganidan keyin ishga tushiriladi.
// Hozirgi taqdim etilgan arxivda plugin loader va tests/helpers orqali plugin mount qilish yo'li mavjud emas.
const test = require('node:test');
const assert = require('node:assert/strict');
const plugin = require('../index');

test('volontyorlik plagini kutilgan manifestni eksport qiladi', () => {
  assert.equal(plugin.name, 'volontyorlik');
  assert.equal(plugin.title, 'Volontyorlik');
  assert.ok(plugin.router);
  assert.ok(Array.isArray(plugin.nav));
});
