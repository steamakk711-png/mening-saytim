// Asosiy va plugin migratsiyalarini tartib bilan, bittadan tranzaksiyada bajaradi.
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const CORE_DIR = path.join(__dirname, 'migrations');
const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');

function collectMigrations() {
  const result = [];
  const readDir = (directory, prefix = '') => {
    if (!fs.existsSync(directory)) return;
    const files = fs.readdirSync(directory)
      .filter((file) => /^\d{3}_.+\.sql$/i.test(file))
      .sort((a, b) => a.localeCompare(b));
    for (const file of files) {
      const name = file.replace(/\.sql$/i, '');
      result.push({
        version: prefix ? `${prefix}:${name}` : name,
        label: prefix ? `${prefix}/${file}` : file,
        filepath: path.join(directory, file),
      });
    }
  };

  readDir(CORE_DIR);
  if (fs.existsSync(PLUGINS_DIR)) {
    const plugins = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const plugin of plugins) readDir(path.join(PLUGINS_DIR, plugin.name, 'migrations'), `plugin:${plugin.name}`);
  }
  return result;
}

async function migrate(pool, { log = console.log } = {}) {
  const client = await pool.connect();
  let lockAcquired = false;
  try {
    await client.query('SELECT pg_advisory_lock(727001)');
    lockAcquired = true;
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const { rows } = await client.query('SELECT version FROM schema_migrations');
    const done = new Set(rows.map((row) => row.version));

    for (const migration of collectMigrations()) {
      if (done.has(migration.version)) continue;
      const sql = fs.readFileSync(migration.filepath, 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [migration.version]);
        await client.query('COMMIT');
        log(`✓ ${migration.version}`);
      } catch (error) {
        await client.query('ROLLBACK');
        const line = error.position ? sql.slice(0, Number(error.position)).split('\n').length : null;
        throw new Error(`Migratsiya ${migration.label} xato: ${error.message}`
          + (line ? `\n  joyi: ${migration.label}, ${line}-qator` : '')
          + (error.where ? `\n  kontekst: ${error.where.split('\n')[0]}` : '')
          + (error.detail ? `\n  tafsilot: ${error.detail}` : ''));
      }
    }
  } finally {
    if (lockAcquired) {
      try { await client.query('SELECT pg_advisory_unlock(727001)'); }
      catch (error) { log(`! Migratsiya lockini bo‘shatishda xato: ${error.message}`); }
    }
    client.release();
  }
}

/** Faol admin bo'lmasa, .env dagi ADMIN_LOGIN/ADMIN_PAROL bilan yaratadi. */
async function ensureAdmin(pool, login, parol, { log = console.log } = {}) {
  const { rows } = await pool.query("SELECT 1 FROM users WHERE role='admin' AND status LIMIT 1");
  if (rows.length) return false;
  if (!login || !parol) {
    log('! Faol admin yo\'q. ADMIN_LOGIN va ADMIN_PAROL ni .env ga yozib, qayta ishga tushiring.');
    return false;
  }
  if (parol.length < 8) throw new Error('ADMIN_PAROL kamida 8 belgi bo\'lsin');
  const hash = await bcrypt.hash(parol, 10);
  await pool.query(
    `INSERT INTO users (ism, familiya, login, parol, role, parol_almashtirish)
     VALUES ('Admin', 'Tizim', $1, $2, 'admin', TRUE)`,
    [login.trim(), hash],
  );
  log(`✓ Admin yaratildi: ${login} (birinchi kirishda parolni almashtiring, keyin ADMIN_PAROL ni .env dan o'chiring)`);
  return true;
}

module.exports = { migrate, ensureAdmin, collectMigrations };

if (require.main === module) {
  const env = require('../config/env');
  const { pool } = require('./pool');
  (async () => {
    try {
      await migrate(pool);
      await ensureAdmin(pool, env.ADMIN_LOGIN, env.ADMIN_PAROL);
      console.log('Migratsiya tugadi.');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    } finally {
      await pool.end();
    }
  })();
}
