// Qo'shimcha UI va silliq interaktivlik (CSP: faqat tashqi fayl)
(function () {
  var root = document.documentElement;
  function saved() { try { return localStorage.getItem('theme'); } catch { return null; } }
  root.dataset.theme = saved() || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    if (tag === 'button') n.type = 'button';
    return n;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

    // 1. Silliq yuklanish chizig'i (sahifa almashishi va HTMX so'rovlarida)
    var bar = el('div', 'nav-progress');
    bar.setAttribute('aria-hidden', 'true');
    document.body.append(bar);
    function startBar() { bar.classList.remove('done'); bar.classList.add('run'); }
    function stopBar() { bar.classList.remove('run'); bar.classList.add('done'); }
    window.addEventListener('pageshow', stopBar);
    document.body.addEventListener('htmx:beforeRequest', startBar);
    document.body.addEventListener('htmx:afterRequest', stopBar);

    // 2. Havolalarni oldindan yuklash (prefetch) — bosganda tez ochilishi uchun
    var prefetched = Object.create(null);
    function prefetch(url) {
      if (!url || prefetched[url]) return;
      prefetched[url] = true;
      var l = document.createElement('link');
      l.rel = 'prefetch';
      l.href = url;
      document.head.append(l);
    }
    document.addEventListener('pointerenter', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a || a.origin !== location.origin || a.hasAttribute('download')) return;
      if (a.pathname === '/logout' || a.pathname === location.pathname) return;
      prefetch(a.href);
    }, true);

    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a || a.origin !== location.origin || a.target || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (a.getAttribute('href').charAt(0) === '#') return;
      startBar();
    });
    document.addEventListener('submit', function (e) {
      if (!e.defaultPrevented) startBar();
    });

    // 3. Tungi / kunduzgi rejim
    var tb = el('button', 'ui-btn theme-btn');
    function label() { tb.textContent = root.dataset.theme === 'dark' ? '☀ Kunduzgi' : '☾ Tungi'; }
    label();
    tb.onclick = function () {
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch { /* ignore */ }
      label();
    };
    var who = document.querySelector('.who');
    if (who) who.prepend(tb); else { tb.classList.add('float'); document.body.append(tb); }

    // 4. Tezkor qidiruv: Ctrl+K (strelka tugmalari bilan ham)
    var links = Array.from(document.querySelectorAll('.nav a'));
    if (links.length && window.HTMLDialogElement && who) {
      var dlg = el('dialog', 'palette'), q = el('input'), list = el('div', 'palette-list');
      q.type = 'search'; q.placeholder = 'Bo‘lim qidirish…'; q.setAttribute('aria-label', 'Bo‘lim qidirish');
      var selIdx = 0;
      var syncSel = function () {
        var items = list.querySelectorAll('a');
        items.forEach(function (item, i) { item.classList.toggle('sel', i === selIdx); });
        if (items[selIdx]) items[selIdx].scrollIntoView({ block: 'nearest' });
      };
      var draw = function () {
        list.textContent = '';
        var term = q.value.trim().toLowerCase();
        links.forEach(function (a) {
          if (term && a.textContent.toLowerCase().indexOf(term) < 0) return;
          var x = el('a', '', a.textContent.trim()); x.href = a.href; list.append(x);
        });
        selIdx = 0;
        if (!list.firstChild) list.append(el('p', 'muted', 'Hech narsa topilmadi'));
        else syncSel();
      };
      var open = function () { if (dlg.open) return; q.value = ''; draw(); dlg.showModal(); q.focus(); };
      q.oninput = draw;
      q.onkeydown = function (e) {
        var items = list.querySelectorAll('a');
        if (!items.length) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); selIdx = (selIdx + 1) % items.length; syncSel(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); selIdx = (selIdx - 1 + items.length) % items.length; syncSel(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (items[selIdx]) items[selIdx].click(); }
      };
      dlg.onclick = function (e) { if (e.target === dlg) dlg.close(); };
      dlg.append(q, list); document.body.append(dlg);
      var sb = el('button', 'ui-btn', '⌕ Qidirish'); sb.onclick = open; who.prepend(sb);
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
      });
    }

    // 5. Parolni ko'rsatish
    document.querySelectorAll('input[type=password]').forEach(function (i) {
      var b = el('button', 'link-btn eye', 'Parolni ko‘rsatish');
      b.onclick = function () {
        var show = i.type === 'password';
        i.type = show ? 'text' : 'password';
        b.textContent = show ? 'Parolni yashirish' : 'Parolni ko‘rsatish';
      };
      i.after(b);
    });

    // 6. Jadval ichida tezkor qidirish (rAF bilan qotmasdan)
    document.querySelectorAll('main table').forEach(function (t) {
      var rows = Array.from(t.querySelectorAll('tbody tr'));
      if (rows.length < 6) return;
      var f = el('input', 'tfilter');
      f.type = 'search'; f.placeholder = 'Shu sahifadan qidirish…'; f.setAttribute('aria-label', f.placeholder);
      var rafId = 0;
      f.oninput = function () {
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(function () {
          var v = f.value.trim().toLowerCase();
          rows.forEach(function (r) {
            r.hidden = v ? r.textContent.toLowerCase().indexOf(v) < 0 : false;
          });
        });
      };
      (t.closest('.table-wrap') || t).before(f);
    });

    // 7. Statistika raqamlari silliq sanab chiqadi
    if (!calm) document.querySelectorAll('.stat b').forEach(function (b) {
      var n = Number(b.textContent), start;
      if (!n) return;
      requestAnimationFrame(function step(ts) {
        start = start || ts;
        var p = Math.min((ts - start) / 450, 1);
        b.textContent = Math.round(n * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(step);
      });
    });

    // 8. Muvaffaqiyat xabarini yopish va avtomatik silliq yo'qotish
    document.querySelectorAll('main .alert.ok').forEach(function (a) {
      var x = el('button', 'link-btn close', '×'); x.setAttribute('aria-label', 'Yopish');
      function dismiss() {
        a.classList.add('fade-out');
        setTimeout(function () { a.remove(); }, 250);
      }
      x.onclick = dismiss;
      a.prepend(x);
      setTimeout(dismiss, 4500);
    });

    // 9. Esc bilan telefondagi menyuni yopish
    document.addEventListener('keydown', function (e) {
      var top = document.querySelector('.top');
      if (e.key === 'Escape' && top) top.classList.remove('open');
    });
  });
})();
