window.BasiraPage = { init: function () {
  if (!UI.init('quiz', true)) return;
  var root = document.querySelector('#app .wrap'), P = new URLSearchParams(location.search);
  var mode = P.get('mode'), concept = P.get('concept');
  var E = Engine, TITLES = { placement: 'اختبار تحديد المستوى', adaptive: 'اختبار متكيّف', concept: 'تدريب على مفهوم', level: 'تدريب بمستوى' };
  var band = P.get('band') || '', level = +P.get('level') || 0;
  var BAND = {}, LVL = {};
  E.bands.forEach(function (b) { BAND[b.id] = b.name; });
  E.levels.forEach(function (l) { LVL[l.n] = l.name; });
  if (mode === 'level' && !BAND[band]) return menu();
  if (!TITLES[mode] || (mode === 'concept' && !E.concepts[concept])) return menu();

  var MAXA = 10, MINA = 6;                        // adaptive: stop between 6 and 10 questions
  var before = E.mastery(Store.attempts());
  var fixed = mode === 'adaptive' ? [] : E.pick(mode, Store.attempts(), { concept: concept, band: band, level: level, count: mode === 'level' ? 8 : 0 });
  var i = 0, answers = [], q, order, answered, pending, whyText = null, asked = {}, lastPlan = null, stopReason = null;
  var session = { asked: {}, results: {} };       // diagnostic evidence gathered in this session

  /* the stage picked at sign-up preselects the level filter, so the field has a use */
  function guessBand() {
    var u = Store.current(), g = (u && u.grade) || '';
    if (/^p/.test(g)) return 'primary';
    if (/^e/.test(g)) return 'prep';
    if (/^s/.test(g) || /^[123]$/.test(g)) return 'secondary';
    return 'prep';
  }

  function menu() {
    var opts = E.data.concepts.map(function (c) { return '<option value="' + c.id + '">' + c.name + '</option>'; }).join('');
    root.innerHTML = '<div class="page-head"><h1>الاختبارات</h1><p>كل سؤال يظهر لك تغذية راجعة فورية. إن أخطأت، نسألك في أي خطوة حدث الخطأ، وقد نطرح سؤالًا تشخيصيًا قصيرًا على الأساس الذي يعتمد عليه السؤال.</p></div>' +
      '<div class="grid g3 modes"><div class="card"><h3>تحديد المستوى</h3><p>سؤال واحد لكل مفهوم من مفاهيم المنصة. الأنسب لبداية الرحلة.</p><a class="btn" href="quiz.html?mode=placement">ابدأ</a></div>' +
      '<div class="card"><h3>اختبار متكيّف</h3><p>السؤال التالي يُختار بعد رؤية إجابتك السابقة: يلاحق الخطأ غير المفهوم، ويقيس الأساس المؤكد، ويضبط الصعوبة. يتوقف عندما تصفو الصورة.</p><a class="btn green" href="quiz.html?mode=adaptive">ابدأ</a></div>' +
      '<div class="card"><h3>تدريب بمستوى</h3><p>8 أسئلة من كل المفاهيم عند مستوى تختاره: المرحلة والصعوبة.</p>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap"><select id="lb" aria-label="اختر المرحلة">' + E.bands.map(function (b) { return '<option value="' + b.id + '"' + (b.id === guessBand() ? ' selected' : '') + '>' + b.name + '</option>'; }).join('') + '</select>' +
      '<select id="ll" aria-label="اختر الصعوبة">' + E.levels.map(function (l) { return '<option value="' + l.n + '"' + (l.n === 2 ? ' selected' : '') + '>' + l.name + '</option>'; }).join('') + '</select></div>' +
      '<button class="btn" id="gl">ابدأ</button></div>' +
      '<div class="card"><h3>تدريب على مفهوم</h3><p>6 أسئلة على مفهوم واحد تختاره.</p><select id="c" aria-label="اختر المفهوم">' + opts + '</select><button class="btn orange" id="go">ابدأ</button></div></div>';
    document.getElementById('go').onclick = function () { location.href = 'quiz.html?mode=concept&concept=' + document.getElementById('c').value; };
    document.getElementById('gl').onclick = function () { location.href = 'quiz.html?mode=level&band=' + document.getElementById('lb').value + '&level=' + document.getElementById('ll').value; };
  }

  /* ---------- question source: fixed list, or chosen one at a time ----- */
  function pickNext() {
    if (mode === 'adaptive') {
      var nx = E.nextAdaptive({ attempts: Store.attempts(), session: answers, asked: asked, max: MAXA, min: MINA });
      if (!nx || nx.stop) { stopReason = nx ? nx.reason : null; return false; }
      q = E.questions[nx.qid]; whyText = nx.reason; asked[nx.qid] = 1;
      return true;
    }
    if (i >= fixed.length) return false;
    q = fixed[i]; whyText = null; asked[q.id] = 1;
    return true;
  }
  function pos() { return mode === 'adaptive' ? answers.length + 1 : i + 1; }
  function total() { return mode === 'adaptive' ? MAXA : fixed.length; }

  function show() {
    answered = false; pending = null;
    order = q.type === 'mcq' ? E.shuffle(q.options.map(function (_, k) { return k; })) : null;
    var body = '<div class="qwrap"><div class="qtop"><span>' + TITLES[mode] + (mode === 'concept' ? ': ' + E.concepts[concept].name : (mode === 'level' ? ': ' + BAND[band] + ' · ' + (LVL[level] || 'كل المستويات') : '')) + '</span><span>سؤال ' + pos() + ' من ' + total() + '</span></div>' +
      '<div class="meter" style="margin-bottom:18px"><i style="width:' + ((pos() - 1) / total() * 100) + '%"></i></div>' +
      (whyText ? '<p class="why"><b>لماذا هذا السؤال:</b> ' + UI.esc(whyText) + '</p>' : '') +
      '<div class="card qbox"><div class="prompt">' + UI.math(q.prompt) + '</div>' + (q.expr ? '<div class="expr">' + UI.mathBlock(q.expr) + '</div>' : '') +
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

  /* ---------- 1. the answer ------------------------------------------- */
  function submit(given, btn) {
    if (answered) return; answered = true;
    var r = E.classify(q, given);
    pending = { given: given, text: r.text, base: r };
    if (q.type === 'mcq') {
      Array.prototype.forEach.call(document.querySelectorAll('.opt'), function (b) {
        b.disabled = true; if (+b.dataset.k === q.answer) b.classList.add('right');
      });
      if (!r.correct && btn) btn.classList.add('wrong');
    } else {
      document.getElementById('ans').disabled = true; document.querySelector('#af button').disabled = true;
    }
    if (r.correct) {
      record({ correct: true, err: null, confidence: 'high', basis: 'answer', step: null,
               hypothesis: null, prereqConfirmed: null, prereqRuledOut: null, diag: null });
      return verdict({ err: null, confidence: 'high', step: null }, null);
    }
    return askStep();
  }

  /* ---------- 2. which step went wrong -------------------------------- */
  function askStep() {
    var steps = q.steps.map(function (s, k) {
      var label = s.text ? '<b>' + UI.esc(s.text) + '</b> ' : '';
      return '<button class="stepopt" data-k="' + k + '"><span class="sn">' + (k + 1) + '</span><span>' + label + (s.math ? UI.mathBlock(s.math) : '') + '</span></button>';
    }).join('');
    document.getElementById('fb').innerHTML =
      '<div class="feedback bad"><b>✘ إجابة غير صحيحة</b> <span class="mut">الصحيحة: ' +
        UI.mathBlock(q.type === 'mcq' ? q.options[q.answer] : q.answer) + '</span>' +
      '<p style="margin:8px 0 0">' + UI.rich(q.explain) + '</p>' +
      '<div class="attr"><h4>في أي خطوة حدث الخطأ؟</h4>' +
      '<p class="mut small">الإجابة الغلط لا تقول لنا سببها. حدّد الخطوة التي تشك فيها، أو اكتبها بنفسك، ونحن نصنّف نوع الخطأ منها.</p>' +
      '<div class="stepopts">' + steps + '</div>' +
      '<div class="row" style="margin-top:12px;gap:10px;flex-wrap:wrap"><button class="chip" id="unk">لا أعرف بالضبط</button></div>' +
      '<form class="typed" id="tf"><input id="ti" autocomplete="off" aria-label="اكتب الخطوة" placeholder="أو اكتبها: «الخطوة 2» أو نص الخطوة"><button class="btn small" type="submit">تأكيد</button></form>' +
      '</div></div>';
    Array.prototype.forEach.call(document.querySelectorAll('.stepopt'), function (b) {
      b.onclick = function () { attribute(+b.dataset.k, 'list', null); };
    });
    document.getElementById('unk').onclick = function () { attribute(null, 'none', null); };
    document.getElementById('tf').onsubmit = function (e) {
      e.preventDefault();
      var v = document.getElementById('ti').value.trim();
      var k = E.matchStep(q, v);
      attribute(k, k == null ? 'typed' : 'list', k == null ? v : null);
    };
    var ti = document.getElementById('ti');
    if (ti) ti.focus();
  }

  function attribute(index, source, note) {
    var res = E.classify(q, pending.given, { index: index, source: source, note: note });
    var at = Store.attempts();
    var diag = E.diagnostic(q, res, E.mastery(at), at, session);
    if (diag && diag.question) {
      session.asked[diag.question.id] = 1;
      diag.answered = undefined;
      return verdict(res, diag);
    }
    if (diag && diag.reuse) diag.answered = diag.correct;
    record(res, diag);
    return verdict(res, diag);
  }

  /* ---------- 3. the verdict ------------------------------------------ */
  function record(res, diag) {
    if (pending.recorded) return;
    pending.recorded = true;
    var v = E.resolve(res, diag, diag ? diag.answered : null);
    var rec = {
      qid: q.id, concept: q.concept, correct: !!res.correct, given: pending.text, err: res.correct ? null : v.err,
      confidence: v.confidence, basis: v.basis, step: v.step || null, hypothesis: v.hypothesis || null,
      prereqConfirmed: v.prereqConfirmed, prereqRuledOut: v.prereqRuledOut, also: v.also,
      diagSkipped: v.diagSkipped,
      diag: diag && (diag.question || diag.reuse) ? { concept: diag.concept, qid: diag.question ? diag.question.id : null, correct: !!diag.answered, reason: diag.reason } : null
    };
    answers.push(rec);
  }

  function confChip(c) {
    var m = { high: ['ok', 'تصنيف مؤكد'], medium: ['mid', 'تصنيف مبدئي'], low: ['low', 'تصنيف غير مؤكد'] }[c] || ['low', 'تصنيف غير مؤكد'];
    return '<span class="conf ' + m[0] + '">' + m[1] + '</span>';
  }

  function classificationHtml(res) {
    var et = E.data.errorTypes[res.err] || E.data.errorTypes.undetermined;
    var h = '<div class="verdict"><div class="row">' + UI.errBadge(res.err) + confChip(res.confidence) + '</div>' +
      '<p class="mut" style="margin:6px 0 0">' + et.desc + '</p>';
    if (res.step) {
      h += '<p style="margin:6px 0 0"><b>الخطوة التي حددتها:</b> ' + (res.step.text ? UI.esc(res.step.text) : '') + ' ' + (res.step.math ? UI.mathBlock(res.step.math) : '') + '</p>';
    }
    if (res.note) h += '<p style="margin:6px 0 0"><b>ما كتبته:</b> ' + UI.esc(res.note) + '</p>';
    if (res.step && res.agree === true) h += '<p class="mut small" style="margin:6px 0 0">الإجابة النهائية تتفق مع هذا النوع، فالتصنيف أقوى.</p>';
    if (res.step && res.agree === false) h += '<p class="mut small" style="margin:6px 0 0">الإجابة النهائية تشير إلى «' + ((E.data.errorTypes[res.hypothesis] || {}).name || 'نوع آخر') + '»، لكن الخطوة التي حددتها هي الأساس في التصنيف.</p>';
    if (!res.step) h += '<p class="mut small" style="margin:6px 0 0">لم نحدد خطوة، فالإجابة وحدها دليل أضعف.</p>';
    return h + '</div>';
  }

  function diagHtml(diag) {
    var dq = diag.question, opts = E.shuffle(dq.options.map(function (_, k) { return k; }));
    return '<div class="diagcard"><h4>سؤال تشخيصي سريع</h4>' +
      '<p class="mut small" style="margin:4px 0 10px">الخطأ قد يبدأ من مفهوم أسبق: <b>' + E.concepts[diag.concept].name + '</b>. سؤال واحد يوضح: هل الأساس سليم أم لا؟</p>' +
      '<div class="prompt">' + UI.math(dq.prompt) + '</div>' + (dq.expr ? '<div class="expr">' + UI.mathBlock(dq.expr) + '</div>' : '') +
      '<div class="opts diagopts">' + opts.map(function (k) { return '<button class="opt" data-dk="' + k + '">' + UI.mathBlock(dq.options[k]) + '</button>'; }).join('') + '</div>' +
      '</div>';
  }

  function outcomeHtml(res, diag) {
    var v = E.resolve(res, diag, diag ? diag.answered : null);
    var h = '';
    if (diag && diag.reuse) {
      h += diag.correct
        ? '<div class="diagres good"><b>استبعدنا الأساس:</b> سؤال التشخيص على <b>' + E.concepts[diag.concept].name + '</b> في هذه الجلسة كان صحيحًا، فلا نعيده.</div>'
        : '<div class="diagres bad"><b>فجوة أساس مؤكدة:</b> سؤال التشخيص على <b>' + E.concepts[diag.concept].name + '</b> في هذه الجلسة لم يُجَب بشكل صحيح، فالأساس هو البداية' + (v.also ? ' (والخطأ المباشر: ' + E.data.errorTypes[v.also].name + ')' : '') + '.</div>';
    } else if (diag && diag.answered === false) {
      h += '<div class="diagres bad"><b>فجوة أساس مؤكدة:</b> سؤال التشخيص على <b>' + E.concepts[diag.concept].name + '</b> لم يُجَب بشكل صحيح. سبب الخطأ هنا يبدأ من الأساس' +
        (v.also ? ' (والخطأ المباشر: ' + E.data.errorTypes[v.also].name + ')' : '') + '.</div>';
    } else if (diag && diag.answered === true) {
      h += '<div class="diagres good"><b>استبعدنا الأساس:</b> أجبت سؤال التشخيص على <b>' + E.concepts[diag.concept].name + '</b> بشكل صحيح، فالأساس ليس السبب' +
        (v.err === 'undetermined' ? '، ولا تكفي الأدلة بعد لتحديد نوع الخطأ.' : '.') + '</div>';
    } else if (diag && diag.skipped) {
      h += '<div class="diagres"><b>الأساس سليم:</b> ' + diag.concepts.map(function (c) { return E.concepts[c].name; }).join('، ') + ' متقن عندك من إجابات سابقة، فاستبعدناه دون سؤال جديد.</div>';
    }
    h += '<div class="row" style="margin-top:14px"><button class="btn" id="nx" autofocus>السؤال التالي</button></div>';
    return h;
  }

  function verdict(res, diag) {
    var head = res.err === null && res.correct !== false
      ? '<b>✔ إجابة صحيحة</b>'
      : '<b>✘ إجابة غير صحيحة</b> <span class="mut">الصحيحة: ' + UI.mathBlock(q.type === 'mcq' ? q.options[q.answer] : q.answer) + '</span>';
    // once the diagnostic has spoken, the badge shows the final type, not the first guess
    var shown = res;
    if (diag && diag.answered !== undefined) {
      var vv = E.resolve(res, diag, diag.answered);
      shown = { err: vv.err, confidence: vv.confidence, step: res.step, agree: res.agree, hypothesis: res.hypothesis, note: res.note, basis: res.basis };
    }
    var cls = res.correct === false || res.err ? classificationHtml(shown) : '';
    var body;
    if (diag && diag.question && diag.answered === undefined) body = diagHtml(diag);
    else body = outcomeHtml(res, diag);
    document.getElementById('fb').innerHTML =
      '<div class="feedback ' + (res.err ? 'bad' : 'good') + '">' + head +
      '<p style="margin:8px 0 0">' + UI.rich(q.explain) + '</p>' + cls + body + '</div>';

    // phase 5: the content-backed assistant sits inside the feedback, with this question's evidence
    if (window.Assistant) {
      var asst = document.createElement('div');
      document.getElementById('fb').appendChild(asst);
      Assistant.mount(asst, {
        concept: q.concept, question: q, error: shown.err || null, step: shown.step || null,
        path: E.buildPath(E.analyze(Store.attempts()))
      });
    }

    if (diag && diag.question && diag.answered === undefined) {
      Array.prototype.forEach.call(document.querySelectorAll('[data-dk]'), function (b) {
        b.onclick = function () {
          var ok = (+b.dataset.dk === diag.question.answer);
          Array.prototype.forEach.call(document.querySelectorAll('[data-dk]'), function (x) {
            x.disabled = true; if (+x.dataset.dk === diag.question.answer) x.classList.add('right');
          });
          if (!ok) b.classList.add('wrong');
          diag.answered = ok;
          session.results[diag.concept] = ok;
          record(res, diag);
          setTimeout(function () { verdict(res, diag); }, 450);
        };
      });
    } else {
      var nx = document.getElementById('nx');
      if (!nx) return;
      var more;
      if (mode === 'adaptive') {
        lastPlan = E.nextAdaptive({ attempts: Store.attempts(), session: answers, asked: asked, max: MAXA, min: MINA });
        more = lastPlan && !lastPlan.stop;
      } else {
        more = i < fixed.length - 1;
      }
      nx.textContent = more ? 'السؤال التالي' : 'إنهاء وعرض النتيجة';
      nx.onclick = function () {
        if (mode === 'adaptive') {
          if (lastPlan && !lastPlan.stop) {
            q = E.questions[lastPlan.qid]; whyText = lastPlan.reason; asked[lastPlan.qid] = 1;
            return show();
          }
          return wrapUp();
        }
        if (i < fixed.length - 1) { i++; show(); } else wrapUp();
      };
      nx.focus();
    }
  }

  /* ---------- 4. session summary -------------------------------------- */
  function wrapUp() {
    Store.addAttempt({ ts: Date.now(), mode: mode, concept: concept || null, answers: answers });
    var at = Store.attempts(), after = E.mastery(at), right = answers.filter(function (a) { return a.correct; }).length;
    var ec = {}; answers.forEach(function (a) { if (a.err) ec[a.err] = (ec[a.err] || 0) + 1; });
    var eq = E.evidenceQuality(at);
    var touched = {}; answers.forEach(function (a) { touched[a.concept] = 1; });
    var confirmed = {};
    answers.forEach(function (a) { if (a.prereqConfirmed) confirmed[a.prereqConfirmed] = (confirmed[a.prereqConfirmed] || 0) + 1; });
    root.innerHTML = '<div class="qwrap stack"><div class="card" style="text-align:center"><h1>' + Math.round(100 * right / answers.length) + '%</h1><p class="mut">' + right + ' إجابة صحيحة من ' + answers.length + '</p>' +
      (stopReason ? '<p class="mut small">' + UI.esc(stopReason) + '</p>' : '') + '</div>' +
      '<div class="card"><h3>أخطاؤك في هذه المحاولة</h3>' + (Object.keys(ec).length ? '<div class="row">' + Object.keys(ec).map(function (k) { return UI.errBadge(k) + ' × ' + ec[k]; }).join(' &nbsp; ') + '</div>' : '<p class="mut">لا أخطاء. أحسنت.</p>') +
      (Object.keys(confirmed).length ? '<p style="margin:10px 0 0">أكد التشخيص فجوة في الأساس عند: <b>' + Object.keys(confirmed).map(function (c) { return E.concepts[c].name; }).join('، ') + '</b>.</p>' : '') +
      '<p class="mut small" style="margin:8px 0 0">' + eq.confirmed + ' خطأ مرتبط بأساس مؤكد، و' + eq.undetermined + ' خطأ لم نحدد نوعه بعد.</p></div>' +
      '<div class="card"><h3>تغيّر الإتقان</h3>' + Object.keys(touched).map(function (id) {
        var b = before[id].score, a = after[id].score, d = b == null ? null : Math.round((a - b) * 100);
        return '<div class="mrow"><span>' + E.concepts[id].name + '</span><div class="meter ' + after[id].status + '"><i style="width:' + Math.round(a * 100) + '%"></i></div><b>' + UI.pct(a) + '</b></div>' +
          (d == null ? '' : '<div class="mut" style="font-size:.85rem;margin:-4px 0 4px">' + (d >= 0 ? '+' : '') + d + ' نقطة عن قبل</div>');
      }).join('') + '</div><div class="row"><a class="btn" href="errors.html">تحليل الأخطاء</a><a class="btn green" href="map.html">خريطة الفهم</a><a class="btn orange" href="path.html">مسار التعلم</a></div></div>';
  }

  if (pickNext()) show(); else wrapUp();
}};
