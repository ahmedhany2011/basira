window.BasiraPage = { init: function () {
  if (!UI.init('map', true)) return;
  var root = document.querySelector('#app .wrap'), at = Store.attempts(), E = Engine, an = E.analyze(at), m = an.mastery;
  var start = new URLSearchParams(location.search).get('c');
  root.innerHTML = '<div class="page-head"><h1>خريطة الفهم</h1><p>كل دائرة مفهوم، والأسهم تذهب من المفهوم السابق إلى ما يعتمد عليه. اضغط على أي مفهوم لترى التفاصيل. الأسهم البرتقالية المتقطعة تُظهر سببًا محتملًا للصعوبة.</p></div>' +
    (at.length ? '' : '<p class="notice" style="margin-bottom:16px">لم تحلّ أي اختبار بعد، لذلك كل المفاهيم رمادية. <a href="quiz.html?mode=placement">ابدأ اختبار تحديد المستوى</a></p>') +
    '<div class="mapwrap"><div class="card graph" id="g"></div><aside class="card side" id="side" aria-live="polite"></aside></div>' +
    '<div class="legend">' + ['mastered', 'review', 'probe', 'untested'].map(function (s) { return '<span><i class="dot" style="background:' + UI.STATUS[s].color + '"></i>' + UI.STATUS[s].label + '</span>'; }).join('') +
    '<span><i class="dot" style="background:none;border-top:3px dashed #f59e0b;border-radius:0;height:0;width:22px"></i>سبب محتمل للصعوبة</span></div>';
  var side = document.getElementById('side');
  function info(id) {
    var c = E.concepts[id], s = m[id], gap = an.gaps.filter(function (g) { return g.concept === id; })[0];
    var h = '<h3>' + c.name + '</h3><p>' + UI.badge(s.status) + (s.score != null ? ' <b>' + UI.pct(s.score) + '</b> <span class="mut">(' + s.right + '/' + s.n + ' إجابات صحيحة)</span>' : '') + '</p>';
    if (c.prereqs.length) h += '<p class="mut" style="margin-bottom:2px">يعتمد على:</p><ul>' + c.prereqs.map(function (p) { return '<li>' + E.concepts[p].name + ' ' + UI.badge(m[p].status) + '</li>'; }).join('') + '</ul>';
    if (gap && gap.causes.length) h += '<p><b>أسباب محتملة:</b> ضعف في ' + gap.causes.map(function (p) { return E.concepts[p].name; }).join('، ') + '.</p>';
    if (gap && gap.toTest.length) h += '<p class="notice">لا نجزم بالسبب: نحتاج أسئلة إضافية في <b>' + gap.toTest.map(function (p) { return E.concepts[p].name; }).join('، ') + '</b> قبل التوصية.</p>';
    var errs = Object.keys(s.errors); if (errs.length) h += '<p>' + errs.map(function (k) { return UI.errBadge(k) + '×' + s.errors[k]; }).join(' ') + '</p>';
    h += '<div class="tip"><b>تذكّر:</b> ' + UI.rich(c.tip) + '<br><span class="example">' + UI.mathBlock(c.example) + '</span></div>';
    h += '<div class="row" style="margin-top:14px"><a class="btn small orange" href="quiz.html?mode=concept&concept=' + id + '">تدرّب على المفهوم</a></div>';
    return h;
  }
  var g = Graph.render(document.getElementById('g'), an, function (id) { side.innerHTML = info(id); }, E.concepts[start] ? start : null);
  if (E.concepts[start]) side.innerHTML = info(start);
  else side.innerHTML = '<h3>اختر مفهومًا</h3><p class="mut">اضغط على أي مفهوم في الخريطة لترى مستوى إتقانك والمفاهيم المرتبطة به وماذا تفعل بعد ذلك.</p>' +
    (an.gaps.length ? '<p><b>' + an.gaps.length + '</b> مفاهيم تحتاج مراجعة. ابدأ بمسار التعلم.</p><a class="btn small" href="path.html">مسار التعلم</a>' : '');
}};
