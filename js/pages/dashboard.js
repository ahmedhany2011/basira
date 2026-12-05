window.BasiraPage = { init: function () {
  if (!UI.init('dashboard', true)) return;
  var u = Store.current(), at = Store.attempts(), root = document.querySelector('#app .wrap');
  var an = Engine.analyze(at), m = an.mastery;
  if (!at.length) {
    root.innerHTML = '<div class="page-head"><h1>أهلًا ' + UI.esc(u.name) + '</h1><p>لوحتك ما زالت فارغة. ابدأ باختبار تحديد المستوى (سؤال لكل مفهوم) لنرسم خريطة فهمك.</p></div>' +
      '<div class="card empty"><div class="big">🧭</div><h2>ابدأ من هنا</h2><p class="mut">نحتاج محاولة واحدة على الأقل لتحليل الأخطاء وبناء المسار.</p>' +
      '<div class="row" style="justify-content:center"><a class="btn" href="quiz.html?mode=placement">اختبار تحديد المستوى</a><button class="btn ghost" id="demo">جرّب ببيانات تجريبية</button></div>' +
      '<p class="mut" style="font-size:.85rem;margin-top:16px">البيانات التجريبية مولّدة آليًا لعرض المنصة، وليست نتيجة طالب حقيقي، ويمكن حذفها في أي وقت.</p></div>';
    document.getElementById('demo').onclick = function () { Store.seedDemo(); location.reload(); };
    return;
  }
  var ids = Object.keys(m), mastered = ids.filter(function (i) { return m[i].status === 'mastered'; }).length;
  var ec = Engine.errorCounts(at), top = Object.keys(ec).sort(function (a, b) { return ec[b] - ec[a]; })[0];
  var path = Engine.buildPath(an), first = path[0];
  var demo = at.some(function (a) { return a.demo; });
  var eq = Engine.evidenceQuality(at), confGaps = 0;
  an.gaps.forEach(function (g) { confGaps += g.confirmed.length; });
  var focus = Engine.concepts[u.focus];
  root.innerHTML = '<div class="page-head"><h1>أهلًا ' + UI.esc(u.name) + '</h1><p>هذه صورة سريعة عن فهمك اليوم.' + (focus ? ' هدفك المعلن: ' + focus.name + '.' : '') + '</p></div>' +
    (demo ? '<p class="notice" style="margin-bottom:18px">أنت ترى بيانات تجريبية مولّدة آليًا. <button class="btn small ghost" id="reset">احذفها وابدأ من الصفر</button></p>' : '') +
    ((confGaps || eq.undetermined) ? '<p class="notice" style="margin-bottom:18px">' +
      (confGaps ? 'التشخيص أكد أن ' + confGaps + ' علاقة صعوبة سببها فجوة في أساس أسبق. ' : '') +
      (eq.undetermined ? eq.undetermined + ' خطأ لم نحدد نوعه بعد، وسنسأل أسئلة أكثر قبل الحكم. ' : '') +
      '<a href="errors.html">تفاصيل الأدلة</a></p>' : '') +
    '<div class="grid g4">' +
    '<div class="card stat"><b style="color:var(--blue2)">' + (Engine.overall(m) == null ? '—' : Engine.overall(m) + '%') + '</b><span>مستوى الإتقان العام</span></div>' +
    '<div class="card stat"><b style="color:var(--green)" dir="ltr">' + mastered + ' / ' + ids.length + '</b><span>مفاهيم متقنة</span></div>' +
    '<div class="card stat"><b style="color:var(--orange)">' + an.gaps.length + '</b><span>مفاهيم تحتاج مراجعة</span></div>' +
    '<div class="card stat"><b style="font-size:1.25rem;line-height:2.4rem">' + (top ? Engine.data.errorTypes[top].name : '—') + '</b><span>أكثر أنواع الأخطاء تكرارًا</span></div></div>' +
    '<div class="grid g2" style="margin-top:18px">' +
    '<div class="card"><h3>خطوتك التالية</h3>' + (first
      ? '<p><b>' + Engine.concepts[first.concept].name + '</b> ' + UI.badge(first.status) + '</p><p class="mut">' + UI.esc(first.why) + '</p><div class="row"><a class="btn orange" href="quiz.html?mode=concept&concept=' + first.concept + '">تدرّب الآن</a><a class="btn ghost" href="path.html">المسار كاملًا (' + path.length + ' خطوات)</a></div>'
      : '<p class="mut">لا توجد فجوات ظاهرة الآن. جرّب اختبارًا متكيّفًا لتأكيد إتقانك.</p><a class="btn green" href="quiz.html?mode=adaptive">اختبار متكيّف</a>') + '</div>' +
    '<div class="card"><h3>ابدأ اختبارًا</h3><p class="mut">اختبار متكيّف يختار أسئلة تناسب مستواك وأخطاءك السابقة.</p><div class="row"><a class="btn" href="quiz.html?mode=adaptive">اختبار متكيّف</a><a class="btn ghost" href="quiz.html?mode=placement">تحديد مستوى</a></div></div></div>' +
    '<div class="card" style="margin-top:18px"><h3>إتقان المفاهيم</h3>' + ids.map(function (id) {
      var s = m[id]; return '<div class="mrow"><span>' + Engine.concepts[id].name + '</span><div class="meter ' + s.status + '"><i style="width:' + (s.score == null ? 0 : Math.round(s.score * 100)) + '%"></i></div><b>' + UI.pct(s.score) + '</b></div>';
    }).join('') + '<p style="margin-top:10px"><a href="map.html">افتح خريطة الفهم ←</a></p></div>';
  var r = document.getElementById('reset'); if (r) r.onclick = function () { Store.clearAttempts(); location.reload(); };
}};
