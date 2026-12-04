window.BasiraPage = { init: function () {
  if (!UI.init('quiz', true)) return;
  var root = document.querySelector('#app .wrap'), P = new URLSearchParams(location.search);
  var mode = P.get('mode'), concept = P.get('concept');
  var E = Engine, TITLES = { placement: 'اختبار تحديد المستوى', adaptive: 'اختبار متكيّف', concept: 'تدريب على مفهوم' };
  if (!TITLES[mode] || (mode === 'concept' && !E.concepts[concept])) return menu();

  var before = E.mastery(Store.attempts());
  var list = E.pick(mode, Store.attempts(), { concept: concept }), i = 0, answers = [], q, order, answered;

  function menu() {
    var opts = E.data.concepts.map(function (c) { return '<option value="' + c.id + '">' + c.name + '</option>'; }).join('');
    root.innerHTML = '<div class="page-head"><h1>الاختبارات</h1><p>كل سؤال يظهر لك تغذية راجعة فورية تشرح نوع الخطأ إن وُجد. ما تجيب عنه يُحفظ ويُستخدم في التحليل.</p></div>' +
      '<div class="grid g3 modes"><div class="card"><h3>تحديد المستوى</h3><p>16 سؤالًا، سؤالان لكل مفهوم (أسهل وأصعب). الأنسب لبداية الرحلة.</p><a class="btn" href="quiz.html?mode=placement">ابدأ</a></div>' +
      '<div class="card"><h3>اختبار متكيّف</h3><p>10 أسئلة يختارها النظام حسب ضعفك وأخطائك السابقة ويضبط الصعوبة.</p><a class="btn green" href="quiz.html?mode=adaptive">ابدأ</a></div>' +
      '<div class="card"><h3>تدريب على مفهوم</h3><p>6 أسئلة على مفهوم واحد تختاره.</p><select id="c" aria-label="اختر المفهوم">' + opts + '</select><button class="btn orange" id="go">ابدأ</button></div></div>';
    document.getElementById('go').onclick = function () { location.href = 'quiz.html?mode=concept&concept=' + document.getElementById('c').value; };
  }

  function show() {
    q = list[i]; answered = false;
    order = q.type === 'mcq' ? E.shuffle(q.options.map(function (_, k) { return k; })) : null;
    var body = '<div class="qwrap"><div class="qtop"><span>' + TITLES[mode] + (mode === 'concept' ? ': ' + E.concepts[concept].name : '') + '</span><span>سؤال ' + (i + 1) + ' من ' + list.length + '</span></div>' +
      '<div class="meter" style="margin-bottom:18px"><i style="width:' + (i / list.length * 100) + '%"></i></div>' +
      '<div class="card qbox"><div class="prompt">' + UI.esc(q.prompt) + '</div>' + (q.expr ? '<div class="expr">' + UI.mathBlock(q.expr) + '</div>' : '') +
      (q.type === 'mcq'
        ? '<div class="opts">' + order.map(function (k) { return '<button class="opt" data-k="' + k + '">' + UI.mathBlock(q.options[k]) + '</button>'; }).join('') + '</div>'
        : '<form class="answer-row" id="af"><input id="ans" inputmode="decimal" autocomplete="off" aria-label="إجابتك" placeholder="اكتب الإجابة" required><button class="btn" type="submit">تأكيد</button></form>') +
      '<div class="hint"><button class="btn small ghost" id="hb">تلميح</button> <span id="ht"></span></div>' +
      '<div id="fb" aria-live="polite"></div></div></div>';
    root.innerHTML = body;
    document.getElementById('hb').onclick = function () { document.getElementById('ht').innerHTML = UI.rich(q.hint); };
    if (q.type === 'mcq') {
      Array.prototype.forEach.call(document.querySelectorAll('.opt'), function (b) { b.onclick = function () { submit(+b.dataset.k, b); }; });
    } else {
      document.getElementById('ans').focus();
      document.getElementById('af').onsubmit = function (e) { e.preventDefault(); submit(document.getElementById('ans').value); };
    }
  }

  function submit(given, btn) {
    if (answered) return; answered = true;
    var r = E.classify(q, given);
    answers.push({ qid: q.id, concept: q.concept, correct: r.correct, given: r.text, err: r.err });
    if (q.type === 'mcq') {
      Array.prototype.forEach.call(document.querySelectorAll('.opt'), function (b) {
        b.disabled = true; if (+b.dataset.k === q.answer) b.classList.add('right');
      });
      if (!r.correct && btn) btn.classList.add('wrong');
    } else {
      document.getElementById('ans').disabled = true; document.querySelector('#af button').disabled = true;
    }
    var et = r.err && E.data.errorTypes[r.err];
    var last = i === list.length - 1;
    document.getElementById('fb').innerHTML = '<div class="feedback ' + (r.correct ? 'good' : 'bad') + '">' +
      '<b>' + (r.correct ? '✔ إجابة صحيحة' : '✘ إجابة غير صحيحة') + '</b>' +
      (et ? ' ' + UI.errBadge(r.err) + '<p class="mut" style="margin:6px 0 0">' + et.desc + '</p>' : '') +
      '<p style="margin:8px 0 0">' + UI.rich(q.explain) + '</p>' +
      '<div style="margin-top:12px"><button class="btn" id="nx" autofocus>' + (last ? 'إنهاء وعرض النتيجة' : 'السؤال التالي') + '</button></div></div>';
    document.getElementById('nx').onclick = function () { if (last) finish(); else { i++; show(); } };
    document.getElementById('nx').focus();
  }

  function finish() {
    Store.addAttempt({ ts: Date.now(), mode: mode, concept: concept || null, answers: answers });
    var at = Store.attempts(), after = E.mastery(at), right = answers.filter(function (a) { return a.correct; }).length;
    var ec = {}; answers.forEach(function (a) { if (a.err) ec[a.err] = (ec[a.err] || 0) + 1; });
    var touched = {}; answers.forEach(function (a) { touched[a.concept] = 1; });
    root.innerHTML = '<div class="qwrap stack"><div class="card" style="text-align:center"><h1>' + Math.round(100 * right / answers.length) + '%</h1><p class="mut">' + right + ' إجابة صحيحة من ' + answers.length + '</p></div>' +
      '<div class="card"><h3>أخطاؤك في هذه المحاولة</h3>' + (Object.keys(ec).length ? '<div class="row">' + Object.keys(ec).map(function (k) { return UI.errBadge(k) + ' × ' + ec[k]; }).join(' &nbsp; ') + '</div>' : '<p class="mut">لا أخطاء. أحسنت.</p>') + '</div>' +
      '<div class="card"><h3>تغيّر الإتقان</h3>' + Object.keys(touched).map(function (id) {
        var b = before[id].score, a = after[id].score, d = b == null ? null : Math.round((a - b) * 100);
        return '<div class="mrow"><span>' + E.concepts[id].name + '</span><div class="meter ' + after[id].status + '"><i style="width:' + Math.round(a * 100) + '%"></i></div><b>' + UI.pct(a) + '</b></div>' +
          (d == null ? '' : '<div class="mut" style="font-size:.85rem;margin:-4px 0 4px">' + (d >= 0 ? '+' : '') + d + ' نقطة عن قبل</div>');
      }).join('') + '</div><div class="row"><a class="btn" href="errors.html">تحليل الأخطاء</a><a class="btn green" href="map.html">خريطة الفهم</a><a class="btn orange" href="path.html">مسار التعلم</a></div></div>';
  }
  show();
}};
