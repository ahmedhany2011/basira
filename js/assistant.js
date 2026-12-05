/* Assistant: answers built only from the seeded content.
   No network, no generated maths. Every sentence comes from a concept tip or example,
   a question's hint / explanation / steps, the error-type table, the student's own
   recorded attempts, or the learning path. When the content has no answer it says so.

   Two front ends use this file:
   - the small panel inside quiz feedback (Assistant.mount)
   - the full chat page assistant.html (js/pages/assistant.js)  */
(function () {
  var D = window.BASIRA_DATA;

  function norm(s) {
    return String(s || '')
      .replace(/[\u064B-\u0652\u0670]/g, '')      // harakat
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[?؟!.,،؛:«»"']/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase().trim();
  }

  /* Words a student may use for each concept, in normalized form. Longest match wins,
     so "قوانين الاسس" beats "اسس" and "كسور جبريه" beats "كسور". */
  var ALIASES = {
    arith: ['العمليات الحسابيه', 'عمليات حسابيه', 'الاشارات', 'اشارات', 'الاشاره', 'سالب', 'موجب', 'الجمع والطرح', 'جمع', 'طرح', 'ضرب', 'قسمه', 'حساب'],
    order: ['ترتيب العمليات', 'ترتيب', 'اولويه', 'الاقواس', 'اقواس'],
    frac: ['الكسور العاديه', 'كسور عاديه', 'الكسور', 'كسور', 'كسر', 'المقامات', 'مقام', 'بسط', 'توحيد'],
    pow: ['الاسس الصحيحه', 'اسس صحيحه', 'الاسس', 'اسس', 'قوه', 'قوى'],
    powlaws: ['قوانين الاسس', 'قوانين', 'ضرب الاسس', 'قسمه الاسس'],
    alg: ['المقادير الجبريه', 'مقادير جبريه', 'المقادير', 'جبر', 'حدود', 'تعويض'],
    algfrac: ['الكسور الجبريه', 'كسور جبريه'],
    lineq: ['المعادلات الخطيه', 'معادلات خطيه', 'معادلات', 'معادله', 'خطيه', 'مجهول']
  };

  function conceptFrom(text) {
    var t = norm(text), best = null, bestLen = 0;
    Object.keys(ALIASES).forEach(function (id) {
      var names = ALIASES[id].concat([norm(D.concepts.filter(function (c) { return c.id === id; })[0].name)]);
      names.forEach(function (n) {
        if (n && t.indexOf(n) >= 0 && n.length > bestLen) { best = id; bestLen = n.length; }
      });
    });
    return best;
  }

  function conceptOf(id) {
    if (!id) return null;
    return D.concepts.filter(function (c) { return c.id === id; })[0] || null;
  }
  function attemptsOf(ctx) {
    if (ctx && ctx.attempts) return ctx.attempts;
    try { return window.Store ? window.Store.attempts() : []; } catch (e) { return []; }
  }
  function masteryOf(ctx) {
    if (ctx && ctx.mastery) return ctx.mastery;
    try { return window.Engine ? window.Engine.mastery(attemptsOf(ctx)) : null; } catch (e) { return null; }
  }
  function pathOf(ctx) {
    if (ctx && ctx.path) return ctx.path;
    try { return window.Engine ? window.Engine.buildPath(window.Engine.analyze(attemptsOf(ctx))) : []; } catch (e) { return []; }
  }
  function stepLine(step) {
    if (!step) return '';
    var text = step.text || '', math = step.math || '';
    return text + (math ? (text ? ' — ' : '') + '`' + math + '`' : '');
  }
  /* Errors this student actually made on one concept, newest counts first. */
  function errorMix(concept, ctx) {
    var counts = {}, total = 0;
    attemptsOf(ctx).forEach(function (a) {
      (a.answers || []).forEach(function (x) {
        if (!x.correct && x.concept === concept && x.err) { counts[x.err] = (counts[x.err] || 0) + 1; total++; }
      });
    });
    return { counts: counts, total: total };
  }
  function mixLine(mix) {
    return Object.keys(mix.counts).sort(function (a, b) { return mix.counts[b] - mix.counts[a]; })
      .map(function (k) { return (D.errorTypes[k] ? D.errorTypes[k].name : k) + ' ×' + mix.counts[k]; }).join('، ');
  }

  var INTENTS = [
    { id: 'help', test: /بتعرف تعمل|تقدر تعمل|انت مين|ماذا تستطيع|بتساعد في ايه|مساعده عامه/ },
    { id: 'error', test: /(لماذا|ليه|ليش).*(خطا|غلط)|سبب (الخطا|الغلط)|نوع (الخطا|الغلط)|تصنيف|ليه غلطت|ليه بغلط/ },
    { id: 'when', test: /(امتي|متي|وقت ايه).*(ابد|ابدا|ذاكر|ادرس)|(ابد|ابدا).*(امتي|متي)|متي ابدا/ },
    { id: 'review', test: /(اراجع|راجع|ابد|ابدا).*(الاول|اول|بايه|بإيه|منين|فين)|ايه اللي اراجعه|ماذا اراجع|من اين ابدا|منين ابدا/ },
    { id: 'progress', test: /مستوا|مستواي|تقدمي|واصل فين|فين واصل|درجاتي|نتيجتي/ },
    { id: 'errors', test: /اخطائي|اكتر خطا|اكثر خطا|انواع الاخطا|تحليل الاخطا|اخطائي كلها/ },
    { id: 'path', test: /اذاكر|ادرس|الخطوه القادمه|بعد كده|مسار|اتعلم ايه|ذاكر ايه/ },
    { id: 'example', test: /مثال|امثله|مثال محلول/ },
    { id: 'hint', test: /تلميح|ساعدني|مساعده|دلني|مش عارف ابدا|وجهني/ },
    { id: 'steps', test: /خطوات|خطوه|طريقه الحل|ازاي الحل|احل ازاي/ },
    { id: 'prereq', test: /اساس|متطلب|سابق|محتاج ايه|محتاج اعرف ايه|بيعتمد علي ايه/ },
    { id: 'avoid', test: /اتجنب|تجنب|اتحسن|ازاي احل صح|ما اعملش ايه|اتفادي/ },
    { id: 'concept', test: /اشرح|فسر|وضح|مفهوم|معني|يعني ايه|ما هي|ايه هي|مش فاهم|مش فهمت|مش واضح|الفكره|مش مستوعب|كلمني عن|احكيلي/ },
    { id: 'greet', test: /^(اهلا|اهلا وسهلا|السلام عليكم|هاي|هلا|ازيك|صباح الخير|مساء الخير)/ }
  ];

  var CAN = 'أقدر أجاوب عن: نوع خطئك في أي مفهوم، شرح المفهوم ومثاله، الأساس الذي يعتمد عليه، ما تراجعه أولًا، وخطوات حل السؤال الحالي، وأحل لك مسألة تكتبها (بالعربي أو بالإنجليزي) مثل «حل المعادلة 3س + 5 = 20».';
  var FALLBACK = 'لا أجد إجابة لهذا في محتوى بصيرة. ' + CAN;

  function reply(input, ctx) {
    ctx = ctx || {};
    var q = norm(input);
    var saidConcept = conceptFrom(input);
    var concept = saidConcept || ctx.concept || ctx.lastConcept || null;
    var c = conceptOf(concept);
    var qq = ctx.question || null;
    var et = ctx.error ? D.errorTypes[ctx.error] : null;
    var parts = [], actions = [], out = { concept: saidConcept || ctx.lastConcept || null };

    /* 1. maths the student typed: solve it, or check it against the question on screen */
    var S = window.Solver;
    if (S) {
      if (ctx.question) {
        var correct = ctx.question.type === 'mcq' ? ctx.question.options[ctx.question.answer] : ctx.question.answer;
        var verdict = S.checkAnswer(input, correct);
        if (verdict !== null) {
          var lines = ['إجابتك `' + String(input).trim() + '` ' + (verdict ? 'صحيحة' : 'غير صحيحة') + '. الصحيحة: `' + correct + '`.'];
          if (ctx.question.explain) lines.push('الشرح: ' + ctx.question.explain);
          return { kind: 'answer', intent: 'check', concept: out.concept, text: lines.join('\n') };
        }
      }
      if (S.looksMathy(input)) {
        var sol = S.solve(input);
        if (sol.ok) {
          var body = ['الحل: `' + sol.answer + '`'];
          if (sol.steps && sol.steps.length) body.push('الخطوات: ' + sol.steps.map(function (x, i) { return (i + 1) + ') `' + x + '`'; }).join(' '));
          body.push('(حساب داخل المتصفح، بلا خادم.)');
          return { kind: 'answer', intent: 'solve', concept: out.concept, text: body.join('\n') };
        }
        return { kind: 'fallback', intent: 'solve', concept: out.concept,
          text: 'لم أستطع حل هذا التعبير: ' + sol.error + '. أقدر أحسب عمليات وكسورًا، وأبسّط تعبيرات في x، وأحل معادلة خطية بمتغير واحد، مثل `3x + 5 = 20` أو `حل المعادلة 3س + 5 = 20`.' };
      }
    }

    var hit = null;
    for (var i = 0; i < INTENTS.length; i++) { if (INTENTS[i].test.test(q)) { hit = INTENTS[i].id; break; } }
    if (!hit) {
      if (saidConcept) hit = 'concept';                 // just a topic: explain it
      else return { kind: 'fallback', intent: null, text: FALLBACK, concept: out.concept };
    }
    out.intent = hit;

    if (hit === 'help') {
      return { kind: 'answer', intent: 'help', concept: out.concept,
        text: 'أنا مساعد بصيرة، أجاوب من محتوى المنصة فقط ولا أخترع حلولًا. ' + CAN };
    }

    if (hit === 'greet') {
      return { kind: 'answer', intent: 'greet', concept: out.concept,
        text: 'أهلًا. اسألني عن أي مفهوم في الرياضيات عندك، أو قل لي «ليه غلطت في الكسور؟» أو «أراجع إيه الأول؟».' };
    }

    if (hit === 'error') {
      // a question is on screen with its own evidence: use it
      if (et && !saidConcept) {
        parts.push('التصنيف: ' + et.name + ' — ' + et.desc);
        if (ctx.step) parts.push('الخطوة التي حددتها: ' + stepLine(ctx.step) + '.');
        if (qq && qq.explain) parts.push('شرح هذا السؤال: ' + qq.explain);
        if (et.fix) parts.push('كيف تعالجه: ' + et.fix);
        actions.push({ label: 'تحليل كل أخطائي', href: 'errors.html' });
      } else if (c) {
        var mix = errorMix(c.id, ctx);
        var m = masteryOf(ctx) || {};
        var st = m[c.id];
        if (mix.total) {
          parts.push('أخطاؤك في ' + c.name + ': ' + mix.total + ' خطأ. الأكثر: ' + mixLine(mix) + '.');
          var top = Object.keys(mix.counts).sort(function (a, b) { return mix.counts[b] - mix.counts[a]; })[0];
          if (D.errorTypes[top] && D.errorTypes[top].fix) parts.push('العلاج: ' + D.errorTypes[top].fix);
        } else {
          parts.push('لا يوجد خطأ مسجّل عندك في ' + c.name + ' حتى الآن. ' +
            (st && st.score != null ? 'مستواك فيه ' + Math.round(st.score * 100) + '%.' : 'اختبره أولًا لنعرف.'));
        }
        parts.push('القاعدة: ' + c.tip);
        if (c.example) parts.push('مثال: `' + c.example + '`');
        actions.push({ label: 'تدرّب على ' + c.name, href: 'quiz.html?mode=concept&concept=' + c.id });
        actions.push({ label: 'تحليل الأخطاء', href: 'errors.html' });
        out.concept = c.id;
      } else {
        var all = errorMix(null, { attempts: attemptsOf(ctx) });
        var counts = {}, total = 0;
        attemptsOf(ctx).forEach(function (a) {
          (a.answers || []).forEach(function (x) { if (!x.correct && x.err) { counts[x.err] = (counts[x.err] || 0) + 1; total++; } });
        });
        if (!total) return { kind: 'fallback', intent: 'error', concept: null, text: 'لا توجد أخطاء مسجّلة عندك بعد، فليس لدي ما أشرحه. ' + CAN };
        parts.push('أخطاؤك المسجّلة: ' + total + ' خطأ. الأكثر: ' + mixLine({ counts: counts }) + '.');
        parts.push('حدد المفهوم لأقول لك سببه: مثلًا «ليه غلطت في الكسور؟».');
        actions.push({ label: 'تحليل الأخطاء', href: 'errors.html' });
      }
    } else if (hit === 'when') {
      if (!c) return { kind: 'fallback', intent: 'when', concept: null, text: 'حدد المفهوم: «امتى أبدأ المعادلات؟» مثلًا. ' + CAN };
      var mw = masteryOf(ctx) || {};
      if (!c.prereqs.length) {
        parts.push(c.name + ' نقطة بداية: لا يعتمد على مفهوم سابق داخل المنصة، فابدأ به في أي وقت.');
      } else {
        var pre = c.prereqs.map(function (p) { return D.concepts.filter(function (x) { return x.id === p; })[0]; });
        var ready = pre.filter(function (p) { return mw[p.id] && mw[p.id].status === 'mastered'; });
        parts.push(c.name + ' يعتمد على: ' + pre.map(function (p) { return p.name; }).join('، ') + '.');
        if (ready.length === pre.length) parts.push('كل أساساته متقنة عندك، فيمكنك البدء فيه الآن.');
        else {
          var missing = pre.filter(function (p) { return !mw[p.id] || mw[p.id].status !== 'mastered'; });
          parts.push('ابدأ بعد إتقان: ' + missing.map(function (p) {
            var s = mw[p.id];
            return p.name + (s && s.score != null ? ' (مستواك ' + Math.round(s.score * 100) + '%)' : ' (لم يُختبر بعد)');
          }).join('، ') + '.');
          actions.push({ label: 'افتح ' + missing[0].name, href: 'quiz.html?mode=concept&concept=' + missing[0].id });
        }
        actions.push({ label: 'المسار الكامل', href: 'path.html' });
      }
      out.concept = c.id;
    } else if (hit === 'review' || hit === 'path') {
      var path = pathOf(ctx);
      if (path.length) {
        var first = path[0], fc = conceptOf(first.concept);
        parts.push('أول ما تراجعه: ' + fc.name + '.');
        if (first.why) parts.push(first.why);
        parts.push('القاعدة: ' + fc.tip);
        if (path[1]) parts.push('بعده: ' + conceptOf(path[1].concept).name + '.');
        actions.push({ label: 'افتح المسار', href: 'path.html' });
        out.concept = first.concept;
      } else {
        parts.push('لا توجد فجوة مسجّلة الآن. ابدأ باختبار قصير حتى أبني لك مسارًا.');
        actions.push({ label: 'اختبار متكيّف', href: 'quiz.html?mode=adaptive' });
      }
    } else if (hit === 'progress') {
      var mm = masteryOf(ctx) || {};
      var known = D.concepts.filter(function (x) { return mm[x.id] && mm[x.id].score != null; });
      if (!known.length) {
        parts.push('لا توجد نتائج بعد. حلّ اختبار تحديد المستوى وسأقول لك مستواك في كل مفهوم.');
        actions.push({ label: 'اختبار تحديد المستوى', href: 'quiz.html?mode=placement' });
      } else {
        var strong = known.slice().sort(function (a, b) { return mm[b.id].score - mm[a.id].score; })[0];
        var weak = known.slice().sort(function (a, b) { return mm[a.id].score - mm[b.id].score; })[0];
        parts.push('أقوى مفهوم عندك: ' + strong.name + ' (' + Math.round(mm[strong.id].score * 100) + '%).');
        parts.push('أضعف مفهوم: ' + weak.name + ' (' + Math.round(mm[weak.id].score * 100) + '%).');
        parts.push('اختُبرت ' + known.length + ' مفاهيم من ' + D.concepts.length + '.');
        actions.push({ label: 'التقرير الكامل', href: 'report.html' });
        out.concept = weak.id;
      }
    } else if (hit === 'errors') {
      var counts2 = {}, total2 = 0;
      attemptsOf(ctx).forEach(function (a) {
        (a.answers || []).forEach(function (x) { if (!x.correct && x.err) { counts2[x.err] = (counts2[x.err] || 0) + 1; total2++; } });
      });
      if (!total2) return { kind: 'fallback', intent: 'errors', concept: null, text: 'لا أخطاء مسجّلة عندك بعد. ' + CAN };
      parts.push('مجموع أخطائك: ' + total2 + '.');
      Object.keys(counts2).sort(function (a, b) { return counts2[b] - counts2[a]; }).forEach(function (k) {
        var t = D.errorTypes[k]; if (!t) return;
        parts.push('• ' + t.name + ': ' + counts2[k] + '. ' + (t.fix || ''));
      });
      actions.push({ label: 'تحليل الأخطاء', href: 'errors.html' });
    } else if (hit === 'example') {
      if (!c || !c.example) return { kind: 'fallback', intent: 'example', concept: out.concept, text: 'لا يوجد مثال مسجّل لهذا المفهوم في المحتوى. ' + CAN };
      parts.push('مثال على ' + c.name + ': `' + c.example + '`');
      parts.push('القاعدة: ' + c.tip);
      out.concept = c.id;
    } else if (hit === 'hint') {
      if (!qq || !qq.hint) return { kind: 'fallback', intent: 'hint', concept: out.concept, text: 'لا يوجد تلميح مسجّل لهذا السؤال في المحتوى. ' + CAN };
      parts.push('تلميح السؤال: ' + qq.hint);
      if (qq.steps && qq.steps[0]) parts.push('ابدأ من: ' + stepLine(qq.steps[0]) + '.');
    } else if (hit === 'steps') {
      if (!qq || !qq.steps) return { kind: 'fallback', intent: 'steps', concept: out.concept, text: 'لا توجد خطوات مسجّلة لهذا السؤال في المحتوى. ' + CAN };
      parts.push('خطوات حل هذا السؤال: ' + qq.steps.map(function (s, i) { return (i + 1) + ') ' + stepLine(s); }).join(' '));
      if (qq.explain) parts.push('الشرح: ' + qq.explain);
    } else if (hit === 'prereq') {
      if (!c) return { kind: 'fallback', intent: 'prereq', concept: null, text: 'حدد مفهومًا أولًا لأقول لك على ماذا يعتمد. ' + CAN };
      if (!c.prereqs.length) parts.push(c.name + ' لا يعتمد على مفهوم سابق داخل المنصة: هو نقطة البداية.');
      else {
        var pre2 = c.prereqs.map(function (p) { return conceptOf(p); });
        parts.push(c.name + ' يعتمد على: ' + pre2.map(function (p) { return p.name; }).join('، ') + '.');
        parts.push('القاعدة في ' + pre2[0].name + ': ' + pre2[0].tip);
        actions.push({ label: 'افتح ' + pre2[0].name, href: 'quiz.html?mode=concept&concept=' + pre2[0].id });
      }
      out.concept = c.id;
    } else if (hit === 'avoid') {
      var mixA = c ? errorMix(c.id, ctx) : { counts: {}, total: 0 };
      var topA = Object.keys(mixA.counts).sort(function (a, b) { return mixA.counts[b] - mixA.counts[a]; })[0];
      var etA = et || (topA ? D.errorTypes[topA] : null);
      if (!etA) return { kind: 'fallback', intent: 'avoid', concept: out.concept, text: 'لا يوجد خطأ مسجّل هنا، فلا أستطيع القول كيف تتجنبه. ' + CAN };
      parts.push('لتجنب «' + etA.name + '»: ' + (etA.fix || etA.desc));
      if (c) parts.push('القاعدة في ' + c.name + ': ' + c.tip);
      if (qq && qq.steps && qq.steps.length) parts.push('راجع الخطوات بالترتيب: ' + qq.steps.map(function (s, i) { return (i + 1) + ') ' + stepLine(s); }).join(' '));
    } else if (hit === 'concept') {
      if (!c) return { kind: 'fallback', intent: 'concept', concept: null, text: 'حدد مفهومًا (من الخريطة أو اكتب اسمه) ثم أشرحه لك. ' + CAN };
      parts.push(c.name + ': ' + c.tip);
      if (c.example) parts.push('مثال من المحتوى: `' + c.example + '`');
      var mixC = errorMix(c.id, ctx);
      if (mixC.total) parts.push('وعندك في هذا المفهوم ' + mixC.total + ' خطأ مسجّل: ' + mixLine(mixC) + '.');
      actions.push({ label: 'تدرّب على ' + c.name, href: 'quiz.html?mode=concept&concept=' + c.id });
      out.concept = c.id;
    }

    if (!parts.length) return { kind: 'fallback', intent: hit, concept: out.concept, text: FALLBACK };
    out.kind = 'answer';
    out.text = parts.join('\n');
    out.actions = actions;
    return out;
  }

  /* ---------- the small panel the pages drop in ------------------------ */
  var BASE_CHIPS = ['اشرح المفهوم', 'تلميح', 'مثال', 'ما الأساس الذي أحتاجه؟', 'خطوات الحل'];
  var ERR_CHIPS = ['لماذا أخطأت؟', 'كيف أتجنب هذا الخطأ؟', 'اشرح المفهوم', 'مثال', 'ما الأساس الذي أحتاجه؟', 'خطوات الحل'];

  function esc(s) { return window.UI && UI.esc ? UI.esc(s) : String(s); }

  function panelHtml(chips) {
    return '<div class="asst-head"><h3>اسأل بصيرة</h3><span class="badge st-probe">مساعد قاعدي</span></div>' +
      '<p class="mut small" style="margin:6px 0 10px">أجيب من محتوى المنصة فقط: المفاهيم والتلميحات والشرح والخطوات. لا أخترع حلولًا، وإن لم يكن الجواب في المحتوى أقول ذلك.</p>' +
      '<div class="chips asst-chips">' + chips.map(function (c) { return '<button type="button" class="chip" data-ask="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>' +
      '<div class="asst-log" aria-live="polite"></div>' +
      '<form class="typed asst-f"><input class="asst-i" autocomplete="off" aria-label="سؤالك للمساعد" placeholder="اكتب سؤالك…"><button class="btn small" type="submit">اسأل</button></form>';
  }

  function mount(host, ctx, chips) {
    if (!host) return null;
    ctx = ctx || {};
    host.className = (host.className ? host.className + ' ' : '') + 'card asst';
    host.innerHTML = panelHtml(chips || (ctx.error ? ERR_CHIPS : BASE_CHIPS));
    var log = host.querySelector('.asst-log'), form = host.querySelector('.asst-f'), input = host.querySelector('.asst-i');
    var state = { lastConcept: ctx.concept || null };

    function ask(text) {
      text = String(text || '').trim();
      if (!text) return null;
      var r = reply(text, Object.assign({}, ctx, { lastConcept: state.lastConcept }));
      if (r.concept) state.lastConcept = r.concept;
      var u = document.createElement('div');
      u.className = 'asst-u'; u.textContent = text;
      var a = document.createElement('div');
      a.className = 'asst-a' + (r.kind === 'fallback' ? ' no' : '');
      a.innerHTML = r.text.split('\n').map(function (p) { return '<p>' + (window.UI ? UI.rich(p) : esc(p)) + '</p>'; }).join('') +
        ((r.actions || []).length ? '<div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap">' +
          r.actions.map(function (x) { return '<a class="btn small ghost" href="' + esc(x.href) + '">' + esc(x.label) + '</a>'; }).join('') + '</div>' : '');
      log.appendChild(u); log.appendChild(a);
      log.scrollTop = log.scrollHeight;
      return r;
    }

    Array.prototype.forEach.call(host.querySelectorAll('[data-ask]'), function (b) {
      b.onclick = function () { ask(b.getAttribute('data-ask')); };
    });
    form.onsubmit = function (e) {
      e.preventDefault();
      if (ask(input.value)) input.value = '';
      input.focus();
    };
    return { ask: ask, ctx: ctx };
  }

  window.Assistant = {
    reply: reply, mount: mount, panel: panelHtml,
    conceptFrom: conceptFrom, norm: norm,
    intents: INTENTS.map(function (i) { return i.id; }),
    FALLBACK: FALLBACK
  };
})();
