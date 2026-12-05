/* UI helpers: header/footer, math rendering, status metadata, auth guard. */
(function () {
  var NAV = [
    ['index.html', 'الرئيسية', 'home'],
    ['dashboard.html', 'لوحتي', 'dashboard'],
    ['quiz.html', 'الاختبارات', 'quiz'],
    ['errors.html', 'تحليل الأخطاء', 'errors'],
    ['map.html', 'خريطة الفهم', 'map'],
    ['path.html', 'مسار التعلم', 'path'],
    ['progress.html', 'التقدم', 'progress'],
    ['assistant.html', 'المساعد', 'assistant'],
    ['report.html', 'التقرير', 'report']
  ];
  var STATUS = {
    mastered: { label: 'متقن', cls: 'st-mastered', color: '#22c55e' },
    review: { label: 'يحتاج مراجعة', cls: 'st-review', color: '#f59e0b' },
    probe: { label: 'يحتاج اختبارًا إضافيًا', cls: 'st-probe', color: '#3b82f6' },
    untested: { label: 'لم يُختبر بعد', cls: 'st-untested', color: '#64748b' }
  };

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  /* Math mini-syntax: [num|den] -> stacked fraction, ^{n} -> superscript */
  function math(s) {
    return esc(s)
      .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '<span class="frac"><span>$1</span><span>$2</span></span>')
      .replace(/\^\{([^}]+)\}/g, '<sup>$1</sup>');
  }
  /* Text with `math` runs: isolates left-to-right expressions inside Arabic sentences */
  function rich(s) {
    return String(s).split('`').map(function (part, i) {
      return i % 2 ? '<bdi class="m-in" dir="ltr">' + math(part) + '</bdi>' : esc(part);
    }).join('');
  }
  function mathBlock(s) { return '<span class="math" dir="ltr">' + math(s) + '</span>'; }
  function pct(x) { return x == null ? '—' : Math.round(x * 100) + '%'; }
  function fmtDate(ts) {
    try { return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' }); }
    catch (e) { return new Date(ts).toLocaleDateString(); }
  }
  function badge(status) {
    var s = STATUS[status]; return '<span class="badge ' + s.cls + '">' + s.label + '</span>';
  }
  function errBadge(code) {
    var e = window.BASIRA_DATA.errorTypes[code]; if (!e) return '';
    return '<span class="badge err" style="--c:' + e.color + '">' + e.name + '</span>';
  }

  function header(active) {
    var u = window.Store.current();
    var links = NAV.map(function (n) {
      return '<a href="' + n[0] + '"' + (n[2] === active ? ' class="active" aria-current="page"' : '') + '>' + n[1] + '</a>';
    }).join('');
    var right = u
      ? '<span class="who">' + esc(u.name) + '</span><button class="btn small ghost" id="logout">خروج</button>'
      : '<a class="btn small" href="auth.html">دخول / حساب جديد</a>';
    var el = document.getElementById('site-header');
    el.innerHTML = '<div class="wrap bar"><a class="brand" href="index.html"><span class="logo" aria-hidden="true">' +
      '<svg viewBox="0 0 32 32" width="30" height="30"><circle cx="16" cy="16" r="13" fill="none" stroke="#60a5fa" stroke-width="2"/><circle cx="16" cy="16" r="5" fill="#22c55e"/><path d="M3 16h6M23 16h6" stroke="#f59e0b" stroke-width="2"/></svg></span>' +
      '<span>بَصيرة<small>BASIRA</small></span></a>' +
      '<button class="menu" id="menu" aria-label="القائمة" aria-expanded="false">☰</button>' +
      '<nav id="nav" aria-label="التنقل الرئيسي">' + links + '</nav><div class="auth">' + right + '</div></div>';
    var lo = document.getElementById('logout');
    if (lo) lo.onclick = function () { window.Store.logout(); location.href = 'index.html'; };
    document.getElementById('menu').onclick = function (e) {
      var open = document.getElementById('nav').classList.toggle('open');
      e.currentTarget.setAttribute('aria-expanded', open);
    };
  }
  function footer() {
    var el = document.getElementById('site-footer');
    if (el) el.innerHTML = '<div class="wrap"><p>بَصيرة · من الخطأ إلى الفهم · نسخة تجريبية للرياضيات لكل المراحل. كل البيانات تُحفظ في متصفحك فقط.</p></div>';
  }
  function guard() {
    if (!window.Store.current()) { location.replace('auth.html?next=' + encodeURIComponent(location.pathname.split('/').pop())); return false; }
    return true;
  }
  function init(active, needAuth) {
    if (needAuth && !guard()) return false;
    header(active); footer(); return true;
  }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }
  window.UI = { rich: rich, init: init, esc: esc, math: math, mathBlock: mathBlock, pct: pct, fmtDate: fmtDate, badge: badge, errBadge: errBadge, STATUS: STATUS, toast: toast };
})();
