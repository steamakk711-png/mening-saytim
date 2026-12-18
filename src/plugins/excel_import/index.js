const router = require('./routes');

module.exports = {
  name: 'excel_import',
  title: 'Excel import',
  router,
  nav: [
    { href: '/admin/excel-import', label: 'Excel orqali import', roles: ['admin', 'dekanat'] },
  ],
};
