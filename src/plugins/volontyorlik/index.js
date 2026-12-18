const router = require('./routes');

module.exports = {
  name: 'volontyorlik',
  title: 'Volontyorlik',
  router,
  nav: [
    { href: '/volontyorlik', label: 'Volontyorlik', roles: ['student', 'admin', 'dekanat'] },
    { href: '/admin/volontyorlik', label: 'Volontyorlik boshqaruvi', roles: ['admin', 'dekanat'] },
  ],
};
