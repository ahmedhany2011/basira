/* Assistant: rule-based answers built only from the seeded content.
   No network, no generated maths. Every sentence comes from a concept tip or example,
   a question's hint / explanation / steps, or the error-type table. When the content
   has no answer, it says so instead of inventing one. */
(function () {
  var D = window.BASIRA_DATA;

  function norm(s) {
    return String(s || '')
      .replace(/[\u064B-\u0652\u0670]/g, '')      // harakat
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[?؟!.,،؛:]/g, ' ')
      .replace(/\s+/g, ' ')
      .toLowerCase().trim();
  }

  var INTENTS = [
    { id: 'error', test: /(لماذا|ليه|ليش).*(خطا|غلط)|سبب (الخطا|الغلط)|نوع (الخطا|الغلط)|تصنيف|ليه غلطت/ },
    { id: 'concept', test: /اشرح|فسر|وضح|مفهوم|معني|يعني ايه|ما هي|ايه هي|مش فاهم|مش فهمت|مش واضح|الفكره|مش مستوعب/ },
    { id: 'hint', test: /تلميح|ساعدني|مساعده|دلني|مش عارف ابدا|منين ابدا/ },
    { id: 'example', test: /مثال|امثله|مثال محلول/ },
    { id: 'prereq', test: /اساس|متطلب|سابق|محتاج ايه|محتاج اعرف ايه/ },
    { id: 'avoid', test: /اتجنب|تجنب|اتحسن|ازاي احل صح|ما اعملش ايه/ },
    { id: 'path', test: /اذاكر|ادرس|الخطوه القادمه|بعد كده|مسار|اتعلم ايه|ابدأ بايه/ },
    { id: 'steps', test: /خطوات|خطوه|طريقه الحل|ازاي الحل/ },
    { id: 'help', test: /بتعرف تعمل|تقدر تعمل|انت مين|ماذا تستطيع|مساعده عامه|بتساعد في ايه/ }
  ];

  var CAN = 'أقدر أجاوب عن: نوع خطئك، شرح المفهوم، تلميح السؤال، مثال من المحتوى، الأساس الذي يعتمد عليه، وخطوات الحل.';

  function conceptOf(ctx) {
    return ctx && ctx.concept && D.concepts.filter(function (c) { return c.id === ctx.concept; })[0];
  }
  function stepLine(step) {
    if (!step) return '';
    var text = step.text || '';
    var math = step.math || '';
    return (text ? text : '') + (math ? (text ? ' — ' : '') + '`' + math + '`' : '');
  }

  function reply(input, ctx) {
    ctx = ctx || {};
    var q = norm(input);
    var hit = null;
    for (var i = 0; i < INTENTS.length; i++) {
      if (INTENTS[i].test.test(q)) { hit = INTENTS[i].id; break; }
    }
    if (!hit) {
      return { kind: 'fallback', intent: null, text: 'لا أجد إجابة لهذا في محتوى بصيرة. ' + CAN };
    }

    var c = conceptOf(ctx), qq = ctx.question || null, et = ctx.error ? D.errorTypes[ctx.error] : null;
    var parts = [], actions = [];

    if (hit === 'help') {
      return { kind: 'answer', intent: 'help', text: 'أنا مساعد قاعدي داخل بصيرة، أجاوب من محتوى المنصة فقط ولا أخترع حلولًا. ' + CAN };
    }
    if (hit === 'error') {
      if (!et) return { kind: 'fallback', intent: 'error', text: 'لم أسجّل نوع خطأ في هذا السؤال بعد، فلا أستطيع تصنيفه. ' + CAN };
      parts.push('التصنيف: ' + et.name + ' — ' + et.desc);
      if (ctx.step) parts.push('الخطوة التي حددتها: ' + stepLine(ctx.step) + '.');
      if (qq && qq.explain) parts.push('شرح هذا السؤال: ' + qq.explain);
      if (et.fix) parts.push('كيف تعالجه: ' + et.fix);
      if (qq) actions.push({ label: 'تحليل كل أخطائي', href: 'errors.html' });
    } else if (hit === 'concept') {
      if (!c) return { kind: 'fallback', intent: 'concept', text: 'حدد مفهومًا أولًا (من الخريطة أو من سؤال حالي) ثم أشرحه لك. ' + CAN };
      parts.push(c.name + ': ' + c.tip);
      if (c.example) parts.push('مثال من المحتوى: `' + c.example + '`');
      actions.push({ label: 'تدرّب على ' + c.name, href: 'quiz.html?mode=concept&concept=' + c.id });
    } else if (hit === 'hint') {
      if (!qq || !qq.hint) return { kind: 'fallback', intent: 'hint', text: 'لا يوجد تلميح مسجّل لهذا السؤال في المحتوى. ' + CAN };
      parts.push('تلميح السؤال: ' + qq.hint);
      if (qq.steps && qq.steps[0]) parts.push('ابدأ من: ' + stepLine(qq.steps[0]) + '.');
    } else if (hit === 'example') {
      if (!c || !c.example) return { kind: 'fallback', intent: 'example', text: 'لا يوجد مثال مسجّل لهذا المفهوم في المحتوى. ' + CAN };
      parts.push('مثال على ' + c.name + ': `' + c.example + '`');
      parts.push('القاعدة: ' + c.tip);
    } else if (hit === 'prereq') {
      if (!c) return { kind: 'fallback', intent: 'prereq', text: 'حدد مفهومًا أولًا لأقول لك على ماذا يعتمد. ' + CAN };
      if (!c.prereqs.length) {
        parts.push(c.name + ' لا يعتمد على مفهوم سابق داخل المنصة: هو نقطة البداية.');
      } else {
        var pre = c.prereqs.map(function (p) {
          return D.concepts.filter(function (x) { return x.id === p; })[0];
        });
        parts.push(c.name + ' يعتمد على: ' + pre.map(function (p) { return p.name; }).join('، ') + '.');
        parts.push('القاعدة في ' + pre[0].name + ': ' + pre[0].tip);
        actions.push({ label: 'افتح ' + pre[0].name + ' على الخريطة', href: 'map.html?c=' + pre[0].id });
      }
    } else if (hit === 'avoid') {
      if (!et) return { kind: 'fallback', intent: 'avoid', text: 'لم أسجّل نوع خطأ هنا، فلا أستطيع القول كيف تتجنبه. ' + CAN };
      parts.push('لتجنب «' + et.name + '»: ' + (et.fix || et.desc));
      if (c) parts.push('القاعدة في ' + c.name + ': ' + c.tip);
      if (qq && qq.steps && qq.steps.length) parts.push('راجع الخطوات بالترتيب: ' + qq.steps.map(function (s, i) { return (i + 1) + ') ' + stepLine(s); }).join(' '));
    } else if (hit === 'path') {
      if (ctx.path && ctx.path.length) {
        var first = ctx.path[0];
        var fc = D.concepts.filter(function (x) { return x.id === first.concept; })[0];
        parts.push('خطوتك القادمة في المسار: ' + fc.name + '.');
        if (first.why) parts.push(first.why);
        parts.push('القاعدة: ' + fc.tip);
        actions.push({ label: 'افتح مسار التعلم', href: 'path.html' });
      } else if (c) {
        parts.push('لا توجد فجوة مسجّلة الآن. أبدأ بـ ' + c.name + ': ' + c.tip);
      } else {
        return { kind: 'fallback', intent: 'path', text: 'المسار يُبنى بعد أول اختبار. ' + CAN };
      }
    } else if (hit === 'steps') {
      if (!qq || !qq.steps) return { kind: 'fallback', intent: 'steps', text: 'لا توجد خطوات مسجّلة لهذا السؤال في المحتوى. ' + CAN };
      parts.push('خطوات حل هذا السؤال: ' + qq.steps.map(function (s, i) { return (i + 1) + ') ' + stepLine(s); }).join(' '));
      if (qq.explain) parts.push('الشرح: ' + qq.explain);
    }

    if (!parts.length) return { kind: 'fallback', intent: hit, text: 'لا أجد ما يكفي في المحتوى للإجابة. ' + CAN };
    return { kind: 'answer', intent: hit, text: parts.join('\n'), actions: actions };
  }


  /* ---------- the panel: a small card the pages drop in ---------------- */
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

    function ask(text) {
      text = String(text || '').trim();
      if (!text) return null;
      var r = reply(text, ctx);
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

  window.Assistant = { reply: reply, mount: mount, panel: panelHtml, intents: INTENTS.map(function (i) { return i.id; }), norm: norm };
})();
