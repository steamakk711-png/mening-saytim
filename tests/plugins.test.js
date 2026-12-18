process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ||= 'postgres://postgres@localhost:5544/dekanat_test?host=/tmp';
process.env.DB_SSL ||= 'false';
process.env.SESSION_SECRET ||= 'test-secret-test-secret-test';
process.env.CRON_SECRET ||= 'test-cron';

const test = require('node:test');
const assert = require('node:assert/strict');
const { discoverPlugins, pluginNavigation } = require('../src/lib/plugins');
const { collectMigrations } = require('../src/db/migrate');

test('barcha modullar manifest orqali topiladi va router bilan yuklanadi', () => {
  const plugins = discoverPlugins({ log: () => {} });
  const names = plugins.map((plugin) => plugin.name).sort();
  assert.deepEqual(names, ['elonlar', 'excel_import', 'iqtidorli_talabalar', 'volontyorlik', 'xona_bron']);
  for (const plugin of plugins) assert.equal(typeof plugin.router, 'function', `${plugin.name} router`);
});

test('plugin menyusi foydalanuvchi roli bo‘yicha filtrlanadi', () => {
  const plugins = discoverPlugins({ log: () => {} });
  const studentLinks = pluginNavigation(plugins, 'student', '/xona_bron');
  assert.ok(studentLinks.some((item) => item.href === '/xona_bron' && item.active));
  assert.ok(studentLinks.some((item) => item.href === '/iqtidorli_talabalar'));
  assert.ok(!studentLinks.some((item) => item.href === '/admin/excel-import'));
  const managerLinks = pluginNavigation(plugins, 'dekanat', '/admin/excel-import');
  assert.ok(managerLinks.some((item) => item.href === '/admin/excel-import' && item.active));
});

test('core va plugin migratsiyalari yagona runner tomonidan aniqlanadi', () => {
  const versions = collectMigrations().map((item) => item.version);
  for (const expected of [
    '001_init',
    'plugin:elonlar:001_init',
    'plugin:excel_import:001_init',
    'plugin:iqtidorli_talabalar:001_init',
    'plugin:iqtidorli_talabalar:002_events_invitations',
    'plugin:volontyorlik:001_init',
    'plugin:xona_bron:002_sinf_turi_va_ish_vaqti',
  ]) assert.ok(versions.includes(expected), `missing migration ${expected}`);
});
