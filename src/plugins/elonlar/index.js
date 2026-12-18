// index.js — elonlar plagini kirish nuqtasi
const router = require('./routes');

module.exports = {
  name: 'elonlar',
  title: 'E\'lonlar',
  router,
  nav: [
    { href: '/elonlar', label: 'E\'lonlar', roles: null },
    { href: '/admin/elonlar', label: 'E\'lonlar boshqaruvi', roles: ['admin', 'dekanat'] },
  ],
};
