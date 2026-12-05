window.BasiraPage = { init: function () {
  if (!UI.init('map', true)) return;
  var root = document.querySelector('#app .wrap'), at = Store.attempts(), E = Engine, an = E.analyze(at), m = an.mastery;
  var start = new URLSearchParams(location.search).get('c');
  root.innerHTML = '<div class="page-head"><h1>خريطة الفهم</h1><p>كل دائرة مفهوم، والأسهم تذهب من المفهوم السابق إلى ما يعتمد عليه. اضغط على أي مفهوم لترى التفاصيل. السهم البنفسجي يعني فجوة أساس أكدها سؤال تشخيصي، والبرتقالي المتقطع يعني سببًا محتملًا لم نتأكد منه بعد.</p></div>' +
    (at.length ? '' : '<p class="notice" style="margin-bottom:16px">لم تحلّ أي اختبار بعد، لذلك كل المفاهيم رمادية. <a href="quiz.html?mode=placement">ابدأ اختبار تحديد المستوى</a></p>') +
    '<div class="mapwrap"><div class="card graph" id="g"></div><aside class="card side" id="side" aria-live="polite"></aside></div>' +
    '<div class="legend">' + ['mastered', 'review', 'probe', 'untested'].map(function (s) { return '<span><i class="dot" style="background:' + UI.STATUS[s].color + '"></i>' + UI.STATUS[s].label + '</span>'; }).join('') +
    '<span><i class="dot" style="background:#e879f9"></i>فجوة أساس مؤكدة بالتشخيص</span>' +
    '<span><i class="dot" style="background:none;border-top:3px dashed #f59e0b;border-radius:0;height:0;width:22px"></i>سبب محتمل (غير مؤكد)</span></div>';
  var side = document.getElementById('side');

  function info(id) {
    var c = E.concepts[id], s = m[id], gap = an.gaps.filter(function (g) { return g.concept === id; })[0];
    var h = '<h3>' + c.name + '</h3><p>' + UI.badge(s.status) + (s.score != null ? ' <b>' + UI.pct(s.score) + '</b> <span class="mut">(' + s.right + '/' + s.n + ' إجابات صحيحة)</span>' : '') + '</p>';
    if (s.confirmedWeak) h += '<p class="ev ok">سؤال تشخيصي أكد أن هذا المفهوم أساس ضعيف عندك.</p>';
    if (s.confirmedWeak) h += '<p class="ev ok">سؤال تشخيصي أكد أن هذا المفهوم أساس ضعيف عندك.</p>';
    if (c.prereqs.length) h += '<p class="mut" style="margin-bottom:2px">يعتمد على:</p><ul>' + c.prereqs.map(function (p) { return '<li>' + E.concepts[p].name + ' ' + UI.badge(m[p].status) + '</li>'; }).join('') + '</ul>';
    if (gap && gap.confirmed.length) {
      h += '<p class="ev ok"><b>فجوة أساس مؤكدة:</b> ' + gap.confirmed.map(function (p) { return E.concepts[p].name; }).join('، ') + '. سؤال التشخيص أثبت أن الصعوبة هنا تبدأ من هذا الأساس.</p>';
    }
    if (gap && gap.suspected.length) {
      h += '<p class="ev"><b>أسباب محتملة:</b> ضعف في ' + gap.suspected.map(function (p) { return E.concepts[p].name; }).join('، ') + '. لم نتأكد بعد أن السبب منها.</p>';
    }
    if (gap && gap.toTest.length) {
      h += '<p class="notice">لا نجزم بالسبب: نحتاج أسئلة إضافية في <b>' + gap.toTest.map(function (p) { return E.concepts[p].name; }).join('، ') + '</b> قبل التوصية.</p>';
    }
    if (gap && gap.undetermined) {
      h += '<p class="mut small">' + gap.undetermined + ' خطأ هنا لم نستطع تحديد نوعه، وسنسأل أسئلة أكثر.</p>';
    }
    var errs = Object.keys(s.errors); if (errs.length) h += '<p>' + errs.map(function (k) { return UI.errBadge(k) + '×' + s.errors[k]; }).join(' ') + '</p>';
    h += '<div class="tip"><b>تذكّر:</b> ' + UI.rich(c.tip) + '<br><span class="example">' + UI.mathBlock(c.example) + '</span></div>';
    h += '<div class="row" style="margin-top:14px"><a class="btn small orange" href="quiz.html?mode=concept&concept=' + id + '">تدرّب على المفهوم</a></div>';
    return h;
  }

  var asstHost = document.createElement('div');
  asstHost.style.marginTop = '18px';
  root.appendChild(asstHost);

  function mountAsst(id) {
    if (!window.Assistant) return;
    asstHost.innerHTML = '';
    var host = document.createElement('div');
    asstHost.appendChild(host);
    Assistant.mount(host, { concept: id }, ['اشرح المفهوم', 'مثال', 'ما الأساس الذي أحتاجه؟', 'ماذا أذاكر بعد ذلك؟']);
  }

  function showInfo(id) {
    side.innerHTML = info(id);
    mountAsst(id);
  }

  var g = Graph.render(document.getElementById('g'), an, function (id) { showInfo(id); }, E.concepts[start] ? start : null);
  if (E.concepts[start]) showInfo(start);
  else {
    var conf = 0; an.gaps.forEach(function (x) { conf += x.confirmed.length; });
    side.innerHTML = '<h3>اختر مفهومًا</h3><p class="mut">اضغط على أي مفهوم في الخريطة لترى مستوى إتقانك والمفاهيم المرتبطة به وماذا تفعل بعد ذلك.</p>' +
      (an.gaps.length ? '<p><b>' + an.gaps.length + '</b> مفاهيم تحتاج مراجعة' + (conf ? '، منها <b>' + conf + '</b> علاقة أساس أكدها التشخيص' : '') + '.</p><a class="btn small" href="path.html">مسار التعلم</a>' : '');
  }
  mountAsst(E.concepts[start] ? start : (an.gaps[0] ? an.gaps[0].concept : E.data.concepts[0].id));
}};
