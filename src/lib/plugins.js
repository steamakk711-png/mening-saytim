'use strict';

// Plaginlar src/plugins/<nom>/index.js manifesti orqali avtomatik ulanadi.
const fs = require('node:fs');
const path = require('node:path');

const PLUGINS_DIR = path.join(__dirname, '..', 'plugins');

function discoverPlugins({ log = console.warn } = {}) {
  if (!fs.existsSync(PLUGINS_DIR)) return [];

  const plugins = [];
  const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const directory = path.join(PLUGINS_DIR, entry.name);
    const manifestPath = path.join(directory, 'index.js');
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const manifest = require(manifestPath);
      if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim()) {
        throw new Error('manifest.name ko‘rsatilmagan');
      }
      if (!manifest.router || typeof manifest.router !== 'function') {
        throw new Error('manifest.router Express router emas');
      }
      if (manifest.name !== entry.name) {
        throw new Error(`papka nomi (${entry.name}) va manifest.name (${manifest.name}) mos emas`);
      }
      plugins.push({
        ...manifest,
        directory,
        publicDir: path.join(directory, 'public'),
        viewsDir: path.join(directory, 'views'),
        nav: Array.isArray(manifest.nav) ? manifest.nav : [],
      });
    } catch (error) {
      log(`[plugin:${entry.name}] yuklanmadi: ${error.message}`);
      throw error;
    }
  }
  return plugins;
}

function mountPluginAssets(app, express, plugins, { maxAge = 0 } = {}) {
  for (const plugin of plugins) {
    if (!fs.existsSync(plugin.publicDir)) continue;
    app.use(`/p/${plugin.name}`, express.static(plugin.publicDir, { fallthrough: false, maxAge }));
  }
}

function mountPluginRoutes(app, plugins) {
  for (const plugin of plugins) app.use(plugin.router);
}

function pluginNavigation(plugins, role, pathname) {
  return plugins.flatMap((plugin) => plugin.nav
    .filter((item) => !Array.isArray(item.roles) || item.roles.includes(role))
    .map((item) => ({
      href: item.href,
      label: item.label || plugin.title || plugin.name,
      active: pathname === item.href || pathname.startsWith(`${item.href}/`),
    })));
}

module.exports = { discoverPlugins, mountPluginAssets, mountPluginRoutes, pluginNavigation };
