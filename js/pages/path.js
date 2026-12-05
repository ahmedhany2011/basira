window.BasiraPage = { init: function () {
  if (!UI.init('path', true)) return;
  var root = document.querySelector('#app .wrap'), at = Store.attempts(), E = Engine, an = E.analyze(at);
  if (!at.length) {
    root.innerHTML = '<div class="page-head"><h1>مسار التعلم</h1></div><div class="card empty"><div class="big">🧭</div><h2>المسار يُبنى بعد أول اختبار</h2><p class="mut">يرتّب النظام المفاهيم التي تحتاجها: الأساسيات أولًا ثم الأصعب.</p><a class="btn" href="quiz.html?mode=placement">اختبار تحديد المستوى</a></div>';
    return;
  }
  var path = E.buildPath(an);
  var head = '<div class="page-head"><h1>مسار التعلم الشخصي</h1><p>رُتّبت الخطوات بحيث تتقن المفاهيم الأساسية قبل التي تعتمد عليها. المسار يُعاد حسابه بعد كل اختبار.</p></div>';
  if (!path.length) {
    root.innerHTML = head + '<div class="card empty"><div class="big">🎉</div><h2>لا توجد فجوات الآن</h2><p class="mut">كل المفاهيم التي اختبرتها متقنة. استمر في الاختبارات المتكيّفة للحفاظ على المستوى.</p><a class="btn green" href="quiz.html?mode=adaptive">اختبار متكيّف</a></div>';
    return;
  }
  var rev = path.filter(function (p) { return p.kind === 'review'; }).length;
  var rep = path.filter(function (p) { return p.kind === 'repair'; }).length;
  var LABEL = { review: 'مراجعة وتدريب', probe: 'اختبار تشخيصي', repair: 'إصلاح أساس مؤكد' };
  var BTN = { review: 'ابدأ التدريب', probe: 'ابدأ الاختبار التشخيصي', repair: 'أصلح الأساس أولًا' };
  root.innerHTML = head + '<div class="notice" style="margin-bottom:18px">' + path.length + ' خطوات: ' + rev + ' مراجعة' + (rep ? '، ' + rep + ' إصلاح أساس أكده التشخيص' : '') + '، و' + (path.length - rev - rep) + ' اختبارات تشخيصية. بعد إنهاء الخطوات حلّ <a href="quiz.html?mode=adaptive">اختبارًا متكيّفًا</a> ليقارن النظام نتيجتك بالسابق.</div>' +
    '<div class="stack">' + path.map(function (p) {
      var c = E.concepts[p.concept], label = LABEL[p.kind] || LABEL.probe;
      return '<div class="card pstep ' + p.kind + '"><div class="pnum">' + p.n + '</div><div><div class="row" style="justify-content:space-between"><h3 style="margin:0">' + c.name + '</h3><span>' + UI.badge(p.status) + ' <span class="badge ' + (p.kind === 'repair' ? 'st-repair' : 'st-untested') + '">' + label + '</span></span></div>' +
        '<p class="mut" style="margin:6px 0">' + UI.esc(p.why) + '</p>' +
        '<p style="margin:6px 0"><b>تذكّر:</b> ' + UI.rich(c.tip) + '</p><div class="example">' + UI.mathBlock(c.example) + '</div>' +
        '<div class="row"><a class="btn small ' + (p.kind === 'review' ? 'orange' : p.kind === 'repair' ? 'repair' : '') + '" href="quiz.html?mode=concept&concept=' + p.concept + '">' + (BTN[p.kind] || BTN.probe) + '</a><a class="btn small ghost" href="map.html?c=' + p.concept + '">على الخريطة</a></div></div></div>';
    }).join('') + '</div>';

  var asst = document.createElement('div');
  root.appendChild(asst);
  if (window.Assistant) {
    Assistant.mount(asst, { path: path, concept: path[0].concept },
      ['ماذا أذاكر بعد ذلك؟', 'اشرح المفهوم', 'ما الأساس الذي أحتاجه؟', 'مثال']);
  }
}};
