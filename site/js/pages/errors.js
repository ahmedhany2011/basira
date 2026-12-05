window.BasiraPage = { init: function () {
  if (!UI.init('errors', true)) return;
  var root = document.querySelector('#app .wrap'), at = Store.attempts(), E = Engine, T = E.data.errorTypes, filter = 'all';
  var mistakes = [];
  at.forEach(function (a) { a.answers.forEach(function (x) { if (!x.correct) mistakes.push({ x: x, ts: a.ts }); }); });
  mistakes.sort(function (a, b) { return b.ts - a.ts; });
  if (!mistakes.length) {
    root.innerHTML = '<div class="page-head"><h1>تحليل الأخطاء</h1></div><div class="card empty"><div class="big">🔍</div><h2>لا توجد أخطاء مسجلة بعد</h2><p class="mut">حلّ اختبارًا وسنسألك في أي خطوة حدث الخطأ، ثم نصنّف نوعه ونشرح سببه.</p><a class="btn" href="quiz.html?mode=placement">ابدأ اختبارًا</a></div>';
    return;
  }
  var ec = E.errorCounts(at), eq = E.evidenceQuality(at), total = mistakes.length;
  var max = Math.max.apply(null, Object.keys(ec).map(function (k) { return ec[k]; }).concat([1]));
  var byC = {}; mistakes.forEach(function (m) { byC[m.x.concept] = (byC[m.x.concept] || 0) + 1; });

  function confChip(c) {
    var m = { high: ['ok', 'مؤكد'], medium: ['mid', 'مبدئي'], low: ['low', 'غير مؤكد'] }[c] || ['low', 'غير مؤكد'];
    return '<span class="conf ' + m[0] + '">' + m[1] + '</span>';
  }
  function evidence(x) {
    var h = '';
    if (x.step) {
      h += '<div class="ev"><b>الخطوة:</b> ' + (x.step.text ? UI.esc(x.step.text) : '') + ' ' + (x.step.math ? UI.mathBlock(x.step.math) : '') + '</div>';
    } else if (x.note) {
      h += '<div class="ev"><b>ما كتبه الطالب:</b> ' + UI.esc(x.note) + '</div>';
    } else {
      h += '<div class="ev mut">لم يحدد الطالب خطوة، فالتصنيف من الإجابة وحدها.</div>';
    }
    if (x.prereqConfirmed) {
      h += '<div class="ev ok"><b>تشخيص:</b> لم يُجب سؤالًا على «' + E.concepts[x.prereqConfirmed].name + '» ← فجوة أساس مؤكدة' + (x.also ? ' (الخطأ المباشر: ' + (T[x.also] ? T[x.also].name : x.also) + ')' : '') + '.</div>';
    } else if (x.prereqRuledOut) {
      h += '<div class="ev"><b>تشخيص:</b> أجاب سؤالًا على «' + E.concepts[x.prereqRuledOut].name + '» بشكل صحيح ← الأساس مستبعد.</div>';
    } else if (x.diagSkipped === 'prereq-mastered') {
      h += '<div class="ev"><b>تشخيص:</b> الأساس متقن من إجابات سابقة ← مستبعد دون سؤال جديد.</div>';
    }
    return h;
  }

  function list() {
    var rows = mistakes.filter(function (m) { return filter === 'all' || m.x.err === filter; }).slice(0, 40);
    return rows.map(function (m) {
      var q = E.questions[m.x.qid], et = T[m.x.err];
      return '<div class="card mistake"><div class="expr">' + (q.expr ? UI.mathBlock(q.expr) : '<span class="mut">' + UI.math(q.prompt) + '</span>') + '</div><div>' +
        '<div class="row">' + UI.errBadge(m.x.err) + confChip(m.x.confidence) + '<span class="mut" style="font-size:.85rem">' + E.concepts[q.concept].name + ' · ' + UI.fmtDate(m.ts) + '</span></div>' +
        '<div class="compare"><span class="w">إجابتك: ' + UI.mathBlock(String(m.x.given)) + '</span><span class="r">الصحيحة: ' + UI.mathBlock(q.type === 'mcq' ? q.options[q.answer] : q.answer) + '</span></div>' +
        evidence(m.x) +
        '<p class="mut" style="margin:0">' + (et ? et.desc + ' ' : '') + UI.rich(q.explain) + '</p>' +
        (et && et.fix ? '<p class="ev"><b>العلاج:</b> ' + UI.esc(et.fix) + '</p>' : '') + '</div></div>';
    }).join('') || '<p class="mut">لا أخطاء من هذا النوع.</p>';
  }

  root.innerHTML = '<div class="page-head"><h1>تحليل الأخطاء</h1><p>لا نكتفي بقول «خطأ». نعرف في أي خطوة حدث، وهل السبب في المفهوم نفسه أم في قانون أم في الحساب أم في أساس أسبق. علاج كل نوع مختلف.</p></div>' +
    '<div class="grid g2"><div class="card bars"><h3>أنواع الأخطاء (' + total + ')</h3>' + Object.keys(T).map(function (k) {
      return '<div class="b" style="--c:' + T[k].color + '"><span>' + T[k].name + '</span><div class="meter"><i style="width:' + Math.round(100 * (ec[k] || 0) / max) + '%"></i></div><b>' + (ec[k] || 0) + '</b></div>';
    }).join('') + '</div>' +
    '<div class="card"><h3>جودة الأدلة</h3>' +
      '<div class="mrow"><span>أخطاء بتصنيف مؤكد</span><b>' + eq.high + '</b></div>' +
      '<div class="mrow"><span>تصنيف مبدئي (خطوة بدون تأكيد الإجابة)</span><b>' + eq.medium + '</b></div>' +
      '<div class="mrow"><span>غير محدد (يحتاج أسئلة أكثر)</span><b>' + eq.low + '</b></div>' +
      '<div class="mrow"><span>فجوات أساس أكدها التشخيص</span><b>' + eq.confirmed + '</b></div>' +
      '<div class="mrow"><span>أساس استُبعد بسؤال تشخيصي</span><b>' + eq.ruledOut + '</b></div>' +
      '<p class="mut small" style="margin:10px 0 0">التصنيف المؤكد يعني أن الطالب حدد الخطوة والإجابة تتفق معها، أو أن سؤالًا تشخيصيًا أكد السبب.</p></div></div>' +
    '<div class="card" style="margin-top:18px"><h3>المفاهيم الأكثر أخطاءً</h3>' + Object.keys(byC).sort(function (a, b) { return byC[b] - byC[a]; }).slice(0, 6).map(function (id) {
      return '<div class="row" style="justify-content:space-between;padding:4px 0"><a href="map.html?c=' + id + '">' + E.concepts[id].name + '</a><b>' + byC[id] + '</b></div>';
    }).join('') + '</div>' +
    '<h2 style="margin-top:30px">سجل الأخطاء</h2><div class="chips" id="chips" role="group" aria-label="تصفية حسب النوع"></div><div class="stack" id="list" style="margin-top:16px"></div>';
  function chips() {
    document.getElementById('chips').innerHTML = [['all', 'الكل']].concat(Object.keys(T).map(function (k) { return [k, T[k].name]; })).map(function (c) {
      return '<button class="chip' + (filter === c[0] ? ' on' : '') + '" data-f="' + c[0] + '">' + c[1] + '</button>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (b) { b.onclick = function () { filter = b.dataset.f; chips(); document.getElementById('list').innerHTML = list(); }; });
  }
  chips(); document.getElementById('list').innerHTML = list();

  // phase 5: the assistant answers from the newest mistake's own evidence
  var asst = document.createElement('div');
  asst.style.marginTop = '26px';
  root.appendChild(asst);
  if (window.Assistant) {
    var last = mistakes[0];
    Assistant.mount(asst, {
      concept: last.x.concept, question: E.questions[last.x.qid], error: last.x.err || null,
      step: last.x.step || null, path: E.buildPath(E.analyze(at))
    });
  }
}};
