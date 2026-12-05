window.BasiraPage = { init: function () {
  if (!UI.init('progress', true)) return;
  var root = document.querySelector('#app .wrap'), at = Store.attempts(), E = Engine, T = E.data.errorTypes;
  if (!at.length) {
    root.innerHTML = '<div class="page-head"><h1>متابعة التقدم</h1></div><div class="card empty"><div class="big">📈</div><h2>لا توجد محاولات بعد</h2><p class="mut">سنعرض تطور أدائك بعد أول اختبار، ونقارن محاولاتك ببعضها.</p><a class="btn" href="quiz.html?mode=placement">ابدأ</a></div>';
    return;
  }
  var ss = E.sessionStats(at), m = E.mastery(at), imp = E.improvement(at), ec = E.errorCounts(at);
  function chart() {
    var W = 640, H = 240, L = 40, R = 20, TP = 20, B = 40, n = ss.length;
    var x = function (i) { return n === 1 ? (W + L - R) / 2 : L + i * (W - L - R) / (n - 1); }, y = function (p) { return TP + (100 - p) * (H - TP - B) / 100; };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="نتائج الاختبارات عبر الزمن">';
    [0, 25, 50, 75, 100].forEach(function (g) { s += '<line class="ax" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(g) + '" y2="' + y(g) + '"/><text x="' + (L - 8) + '" y="' + (y(g) + 4) + '" text-anchor="end">' + g + '%</text>'; });
    s += '<polyline class="ln" points="' + ss.map(function (p, i) { return x(i) + ',' + y(p.pct); }).join(' ') + '"/>';
    ss.forEach(function (p, i) { s += '<circle class="pt" cx="' + x(i) + '" cy="' + y(p.pct) + '" r="6"><title>' + p.pct + '%</title></circle><text x="' + x(i) + '" y="' + (y(p.pct) - 12) + '" text-anchor="middle" style="fill:#e9eefc">' + p.pct + '%</text><text x="' + x(i) + '" y="' + (H - 14) + '" text-anchor="middle">' + (i + 1) + '</text>'; });
    return s + '</svg>';
  }
  var ids = Object.keys(m).filter(function (i) { return m[i].n; });
  var ek = Object.keys(ec).sort(function (a, b) { return ec[b] - ec[a]; }), emax = ec[ek[0]] || 1;
  var first = ss[0].pct, last = ss[ss.length - 1].pct;
  root.innerHTML = '<div class="page-head"><h1>متابعة التقدم</h1><p>يقارن النظام أداءك بين المحاولات. هذه مقارنة داخل المنصة فقط، ولا تثبت تحسنًا دراسيًا قبل تجربة مع طلاب حقيقيين.</p></div>' +
    '<div class="grid g3"><div class="card stat"><b>' + ss.length + '</b><span>محاولات</span></div><div class="card stat"><b>' + last + '%</b><span>آخر نتيجة</span></div>' +
    '<div class="card stat"><b class="delta ' + (last >= first ? 'up' : 'down') + '">' + (last >= first ? '+' : '') + (last - first) + '</b><span>التغير عن أول محاولة (نقطة مئوية)</span></div></div>' +
    '<div class="grid g2" style="margin-top:18px"><div class="card chart"><h3>نتيجة كل محاولة</h3>' + chart() + '</div>' +
    '<div class="card bars"><h3>الأخطاء الأكثر تكرارًا</h3>' + (ek.length ? ek.map(function (k) { return '<div class="b" style="--c:' + T[k].color + '"><span>' + T[k].name + '</span><div class="meter"><i style="width:' + Math.round(100 * ec[k] / emax) + '%"></i></div><b>' + ec[k] + '</b></div>'; }).join('') : '<p class="mut">لا أخطاء.</p>') + '</div></div>' +
    '<div class="card" style="margin-top:18px"><h3>إتقان كل مفهوم، وتحسنه بعد المراجعة</h3>' + ids.map(function (id) {
      var d = imp[id]; return '<div class="mrow"><span>' + E.concepts[id].name + '</span><div class="meter ' + m[id].status + '"><i style="width:' + Math.round(m[id].score * 100) + '%"></i></div><b>' + UI.pct(m[id].score) + '</b></div>' +
        (d ? '<div class="mut" style="font-size:.85rem;margin:-4px 0 6px">أول جلسة ' + d.first + '% ← آخر جلسة <span class="delta ' + (d.latest >= d.first ? 'up' : 'down') + '">' + d.latest + '%</span></div>' : '');
    }).join('') + '</div>' +
    '<div class="card" style="margin-top:18px;overflow-x:auto"><h3>سجل المحاولات</h3><table><thead><tr><th>#</th><th>التاريخ</th><th>النوع</th><th>الإجابات الصحيحة</th><th>النتيجة</th></tr></thead><tbody>' +
    ss.slice().reverse().map(function (p, i) { var k = ss.length - i, nm = { placement: 'تحديد مستوى', adaptive: 'متكيّف', concept: 'تدريب مفهوم', level: 'تدريب مستوى' }[p.mode] || p.mode;
      return '<tr><td>' + k + '</td><td>' + UI.fmtDate(p.ts) + '</td><td>' + nm + (p.demo ? ' <span class="badge st-untested">تجريبي</span>' : '') + '</td><td>' + p.right + ' / ' + p.total + '</td><td><b>' + p.pct + '%</b></td></tr>'; }).join('') + '</tbody></table></div>';
}};
