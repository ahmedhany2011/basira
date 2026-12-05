/* Progress report: one printable page built from the same evidence the analysis pages use. */
window.BasiraPage = { init: function () {
  if (!UI.init('report', true)) return;
  var root = document.querySelector('#app .wrap'), u = Store.current(), at = Store.attempts(), E = Engine;
  var an = E.analyze(at), m = an.mastery, T = E.data.errorTypes;

  if (!at.length) {
    root.innerHTML = '<div class="page-head"><h1>تقرير التقدم</h1></div><div class="card empty"><div class="big">🧾</div><h2>لا توجد بيانات بعد</h2><p class="mut">التقرير يُبنى من محاولاتك وأدلة الخطوات والأسئلة التشخيصية. ابدأ باختبار.</p><a class="btn" href="quiz.html?mode=placement">ابدأ اختبارًا</a></div>';
    return;
  }

  var ss = E.sessionStats(at), eq = E.evidenceQuality(at), ec = E.errorCounts(at), path = E.buildPath(an);
  var ids = Object.keys(m), tested = ids.filter(function (i) { return m[i].n; });
  var mastered = ids.filter(function (i) { return m[i].status === 'mastered'; });
  var last = ss[ss.length - 1], overall = E.overall(m);
  var today = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });

  function errList(id) {
    var e = m[id].errors, k = Object.keys(e);
    if (!k.length) return '—';
    return k.sort(function (a, b) { return e[b] - e[a]; }).map(function (x) { return (T[x] ? T[x].name : x) + ' ×' + e[x]; }).join('، ');
  }
  function preList(id) {
    var g = m[id].prereqGaps, k = Object.keys(g);
    if (!k.length) return '—';
    return k.map(function (p) { return E.concepts[p].name + ' ×' + g[p]; }).join('، ');
  }
  var KIND = { review: 'مراجعة وتدريب', probe: 'اختبار تشخيصي', repair: 'إصلاح أساس مؤكد' };

  root.innerHTML = '<div class="row noprint" style="justify-content:space-between;margin-bottom:14px"><div class="page-head" style="margin:0"><h1>تقرير التقدم</h1><p>صفحة واحدة قابلة للطباعة أو الحفظ كملف PDF من نافذة الطباعة.</p></div>' +
      '<div class="row"><button class="btn" id="pr">طباعة / حفظ PDF</button><a class="btn ghost" href="progress.html">متابعة التقدم</a></div></div>' +

    '<div class="report" id="rep">' +
      '<div class="rhead"><div><h2>بَصيرة · تقرير تقدم الطالب</h2><p class="mut">من الخطأ إلى الفهم · نسخة تجريبية للرياضيات (الصف الأول الثانوي)</p></div>' +
        '<div class="rmeta"><b>' + UI.esc(u.name) + '</b><span>' + UI.esc(u.email) + '</span><span>' + today + '</span></div></div>' +

      '<div class="rstats">' +
        '<div><b>' + ss.length + '</b><span>محاولات</span></div>' +
        '<div><b>' + last.pct + '%</b><span>آخر نتيجة</span></div>' +
        '<div><b>' + (overall == null ? '—' : overall + '%') + '</b><span>متوسط الإتقان</span></div>' +
        '<div><b dir="ltr">' + mastered.length + ' / ' + ids.length + '</b><span>مفاهيم متقنة</span></div>' +
        '<div><b>' + an.gaps.length + '</b><span>مفاهيم تحتاج مراجعة</span></div>' +
      '</div>' +

      '<h3>1. حالة كل مفهوم</h3>' +
      '<table class="rtable"><thead><tr><th>المفهوم</th><th>الحالة</th><th>الإتقان</th><th>الإجابات</th><th>أنواع الأخطاء</th><th>فجوات أساس مؤكدة</th></tr></thead><tbody>' +
      ids.map(function (id) {
        return '<tr><td>' + E.concepts[id].name + '</td><td>' + UI.STATUS[m[id].status].label + '</td><td dir="ltr">' + UI.pct(m[id].score) + '</td>' +
          '<td dir="ltr">' + m[id].right + ' / ' + m[id].n + '</td><td>' + errList(id) + '</td><td>' + preList(id) + '</td></tr>';
      }).join('') + '</tbody></table>' +

      '<h3>2. أنواع الأخطاء</h3>' +
      '<table class="rtable"><thead><tr><th>النوع</th><th>العدد</th><th>المعنى</th></tr></thead><tbody>' +
      Object.keys(T).map(function (k) {
        return '<tr><td>' + T[k].name + '</td><td dir="ltr">' + (ec[k] || 0) + '</td><td class="mut">' + T[k].desc + '</td></tr>';
      }).join('') + '</tbody></table>' +

      '<h3>3. جودة الأدلة</h3>' +
      '<table class="rtable"><tbody>' +
        '<tr><td>أخطاء بتصنيف مؤكد (خطوة + إجابة متوافقة، أو تشخيص)</td><td dir="ltr">' + eq.high + '</td></tr>' +
        '<tr><td>تصنيف مبدئي (خطوة بدون تأكيد من الإجابة)</td><td dir="ltr">' + eq.medium + '</td></tr>' +
        '<tr><td>غير محدد (لم تكفِ الأدلة)</td><td dir="ltr">' + eq.low + '</td></tr>' +
        '<tr><td>فجوات أساس أكدها سؤال تشخيصي</td><td dir="ltr">' + eq.confirmed + '</td></tr>' +
        '<tr><td>أساس استُبعد بسؤال تشخيصي</td><td dir="ltr">' + eq.ruledOut + '</td></tr>' +
      '</tbody></table>' +

      '<h3>4. خطة العمل الحالية</h3>' +
      (path.length ? '<ol class="rpath">' + path.map(function (p) {
        return '<li><b>' + E.concepts[p.concept].name + '</b> <span class="mut">(' + (KIND[p.kind] || '') + ')</span><br><span class="mut">' + UI.esc(p.why) + '</span></li>';
      }).join('') + '</ol>' : '<p class="mut">لا توجد فجوات ظاهرة الآن. استمر في الاختبارات المتكيّفة للحفاظ على المستوى.</p>') +

      '<p class="rnote">هذا التقرير مبني على بيانات محفوظة في متصفح الطالب فقط، وعلى تصنيف الأخطاء من الخطوة التي يحددها الطالب ومن أسئلة تشخيصية قصيرة. المقارنة داخل المنصة فقط، ولا تثبت تحسنًا دراسيًا قبل تجربة مع طلاب حقيقيين.</p>' +
    '</div>';

  document.getElementById('pr').onclick = function () { window.print(); };
}};
