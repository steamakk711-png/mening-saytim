// Qo'shimcha UI (CSP: faqat tashqi fayl)
(function () {
  var root = document.documentElement;
  function saved() { try { return localStorage.getItem('theme'); } catch (e) { return null; } }
  var theme = saved() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.dataset.theme = theme;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    if (tag === 'button') n.type = 'button';
    return n;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Tungi / kunduzgi rejim
    var tb = el('button', 'ui-btn theme-btn');
    function label() { tb.textContent = root.dataset.theme === 'dark' ? '☀ Kunduzgi' : '☾ Tungi'; }
    label();
    tb.onclick = function () {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch (e) {}
      label();
    };
    var who = document.querySelector('.who');
    if (who) who.prepend(tb); else { tb.classList.add('float'); document.body.append(tb); }

    // Tezkor qidiruv: Ctrl+K
    var links = Array.from(document.querySelectorAll('.nav a'));
    if (links.length && window.HTMLDialogElement) {
      var dlg = el('dialog', 'palette'), q = el('input'), list = el('div', 'palette-list');
      q.type = 'search'; q.placeholder = 'Bo‘lim qidirish…'; q.setAttribute('aria-label', 'Bo‘lim qidirish');
      var draw = function () {
        list.textContent = '';
        links.forEach(function (a) {
          if (a.textContent.toLowerCase().indexOf(q.value.toLowerCase()) < 0) return;
          var x = el('a', '', a.textContent.trim()); x.href = a.href; list.append(x);
        });
        if (!list.firstChild) list.append(el('p', 'muted', 'Hech narsa topilmadi'));
      };
      var open = function () { if (dlg.open) return; q.value = ''; draw(); dlg.showModal(); q.focus(); };
      q.oninput = draw;
      q.onkeydown = function (e) { if (e.key === 'Enter') { var a = list.querySelector('a'); if (a) a.click(); } };
      dlg.onclick = function (e) { if (e.target === dlg) dlg.close(); };
      dlg.append(q, list); document.body.append(dlg);
      var sb = el('button', 'ui-btn', '⌕ Qidirish'); sb.onclick = open; who.prepend(sb);
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
      });
    }

    // Parolni ko'rsatish
    document.querySelectorAll('input[type=password]').forEach(function (i) {
      var b = el('button', 'link-btn eye', 'Parolni ko‘rsatish');
      b.onclick = function () {
        var show = i.type === 'password';
        i.type = show ? 'text' : 'password';
        b.textContent = show ? 'Parolni yashirish' : 'Parolni ko‘rsatish';
      };
      i.after(b);
    });

    // Jadval ichida qidirish (5 qatordan ko'p bo'lsa; faqat shu sahifadagi qatorlar)
    document.querySelectorAll('main table').forEach(function (t) {
      if (t.querySelectorAll('tbody tr').length < 6) return;
      var f = el('input', 'tfilter');
      f.type = 'search'; f.placeholder = 'Shu sahifadan qidirish…'; f.setAttribute('aria-label', f.placeholder);
      f.oninput = function () {
        t.querySelectorAll('tbody tr').forEach(function (r) {
          r.hidden = r.textContent.toLowerCase().indexOf(f.value.toLowerCase()) < 0;
        });
      };
      (t.closest('.table-wrap') || t).before(f);
    });

    // Statistika raqamlari sanab chiqadi
    if (!calm) document.querySelectorAll('.stat b').forEach(function (b) {
      var n = Number(b.textContent), start;
      if (!n) return;
      requestAnimationFrame(function step(ts) {
        start = start || ts;
        var p = Math.min((ts - start) / 700, 1);
        b.textContent = Math.round(n * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(step);
      });
    });

    // Muvaffaqiyat xabarini yopish tugmasi
    document.querySelectorAll('main .alert.ok').forEach(function (a) {
      var x = el('button', 'link-btn close', '×'); x.setAttribute('aria-label', 'Yopish');
      x.onclick = function () { a.remove(); };
      a.prepend(x);
    });

    // Esc bilan telefondagi menyuni yopish
    document.addEventListener('keydown', function (e) {
      var top = document.querySelector('.top');
      if (e.key === 'Escape' && top) top.classList.remove('open');
    });
  });
})();
