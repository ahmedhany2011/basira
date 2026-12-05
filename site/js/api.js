/* Server adapter.
   Served by basira_server, the page talks to the Python engine over /api:
   accounts, the next question, the diagnosis of each answer and the stored
   attempts all come from the server. Opened straight from disk (file://), the
   health check fails, this file does nothing, and the site runs on
   localStorage exactly as it did before. */
(function () {
  var API = { enabled: false, base: '/api', lastError: null };
  window.BasiraAPI = API;

  /* The two content banks are the same eight concepts in the same teaching
     order; the site uses short ids, the engine uses C01..C08. */
  var CONCEPT_TO_ENGINE = {
    arith: 'C01', order: 'C02', frac: 'C03', pow: 'C04',
    powlaws: 'C05', alg: 'C06', algfrac: 'C07', lineq: 'C08'
  };
  var ENGINE_TO_CONCEPT = {};
  Object.keys(CONCEPT_TO_ENGINE).forEach(function (k) { ENGINE_TO_CONCEPT[CONCEPT_TO_ENGINE[k]] = k; });

  /* The engine's seven error codes against the site's seven badges. */
  var ERROR_TO_SITE = {
    arithmetic_slip: 'arith',
    rule_application: 'law',
    order_of_operations: 'order',
    concept_misunderstanding: 'concept',
    sign_error: 'sign',
    prerequisite_gap: 'prereq',
    undetermined: 'undetermined'
  };
  var SESSION_KEY = 'basira.server.student';

  API.conceptToEngine = function (id) { return CONCEPT_TO_ENGINE[id] || id; };
  API.engineToConcept = function (id) { return ENGINE_TO_CONCEPT[id] || id; };
  API.errorToSite = function (code) { return ERROR_TO_SITE[code] || null; };

  /* ---------- transport ------------------------------------------------ */
  function request(method, path, body) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open(method, path, true);
      x.setRequestHeader('Accept', 'application/json');
      if (body !== undefined) x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        var data = null;
        try { data = x.responseText ? JSON.parse(x.responseText) : null; } catch (e) { data = null; }
        if (x.status >= 200 && x.status < 300) resolve(data);
        else reject(new Error((data && data.error) || ('HTTP ' + x.status)));
      };
      x.onerror = function () { reject(new Error('network error')); };
      x.send(body === undefined ? null : JSON.stringify(body));
    });
  }
  /* One blocking read at page load, so Store.attempts() stays synchronous and
     every existing page keeps working unchanged. */
  function requestSync(path) {
    try {
      var x = new XMLHttpRequest();
      x.open('GET', path, false);
      x.send(null);
      if (x.status === 200) return JSON.parse(x.responseText);
      return null;
    } catch (e) { return null; }
  }

  function requestSyncPost(path, body) {
    try {
      var x = new XMLHttpRequest();
      x.open('POST', path, false);
      x.setRequestHeader('Content-Type', 'application/json');
      x.setRequestHeader('Accept', 'application/json');
      x.send(JSON.stringify(body || {}));
      var data = null;
      try { data = x.responseText ? JSON.parse(x.responseText) : null; } catch (e) { data = null; }
      if (x.status >= 200 && x.status < 300) return { ok: true, data: data };
      return { ok: false, error: (data && data.error) || ('HTTP ' + x.status) };
    } catch (e) { return { ok: false, error: e.message }; }
  }

  API.get = function (path) { return request('GET', path); };
  API.post = function (path, body) { return request('POST', path, body || {}); };

  /* ---------- mode detection ------------------------------------------- */
  (function detect() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    var health = requestSync(API.base + '/health');
    if (!health || health.status !== 'ok') return;
    API.enabled = true;
    API.health = health;
    document.documentElement.setAttribute('data-basira-mode', 'server');
  })();

  if (!API.enabled) return;   // static file: leave the site exactly as it was

  /* ---------- session: an HttpOnly cookie the server sets -------------- */
  var me = { user: null, studentId: null, loaded: false };

  function fetchMe() {
    var data = requestSync(API.base + '/auth/me');
    me.user = data && data.user ? data.user : null;
    me.studentId = data && data.student_id ? data.student_id : null;
    me.loaded = true;
    return me;
  }
  API.me = function (refresh) { return (refresh || !me.loaded) ? fetchMe() : me; };
  API.studentId = function () { return API.me().studentId; };

  function postSync(path, body) {
    try {
      var x = new XMLHttpRequest();
      x.open('POST', API.base + path, false);
      x.setRequestHeader('Content-Type', 'application/json');
      x.setRequestHeader('Accept', 'application/json');
      x.send(JSON.stringify(body || {}));
      var data = null;
      try { data = x.responseText ? JSON.parse(x.responseText) : null; } catch (e) { data = null; }
      if (x.status >= 200 && x.status < 300) return { ok: true, data: data };
      return { ok: false, error: (data && data.error) || ('HTTP ' + x.status) };
    } catch (e) { return { ok: false, error: 'تعذّر الاتصال بالخادم.' }; }
  }

  /* ---------- server attempts, in the shape the pages already read ------ */
  var cache = { attempts: null };

  function siteQuestionFor(concept) {
    var Q = (window.BASIRA_DATA && window.BASIRA_DATA.questions) || [];
    for (var i = 0; i < Q.length; i++) if (Q[i].concept === concept) return Q[i].id;
    return Q.length ? Q[0].id : null;
  }

  API.toSiteAttempts = function (rows) {
    var out = [];
    (rows || []).forEach(function (row) {
      var concept = API.engineToConcept(row.concept_id);
      var err = row.errors && row.errors.length ? API.errorToSite(row.errors[0].code) : null;
      var confidence = row.errors && row.errors.length
        ? (row.errors[0].confidence >= 0.7 ? 'high' : (row.errors[0].confidence >= 0.5 ? 'medium' : 'low'))
        : (row.correct ? 'high' : 'low');
      out.push({
        id: 'srv' + row.attempt_id,
        ts: Date.parse(row.created_at) || Date.now(),
        mode: 'server',
        answers: [{
          qid: siteQuestionFor(concept),
          concept: concept,
          correct: !!row.correct,
          given: row.answer,
          err: row.correct ? null : (err || 'undetermined'),
          confidence: confidence,
          step: null,
          basis: 'answer',
          prereqConfirmed: null,
          prereqRuledOut: null,
          server: { attempt_id: row.attempt_id, code: row.errors && row.errors.length ? row.errors[0].code : null }
        }]
      });
    });
    out.sort(function (a, b) { return a.ts - b.ts; });
    return out;
  };

  API.historySync = function (refresh) {
    var sid = API.studentId();
    if (!sid) return [];
    if (cache.attempts && !refresh) return cache.attempts;
    var data = requestSync(API.base + '/students/' + sid + '/attempts?limit=200');
    cache.attempts = API.toSiteAttempts((data && data.attempts) || []);
    return cache.attempts;
  };

  /* ---------- Store, backed by the server and the session cookie -------- */
  var Store = {
    register: function (o) {
      var email = String((o && o.email) || '').trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) return { ok: false, msg: 'البريد الإلكتروني غير صحيح.' };
      if (!o.name || o.name.trim().length < 2) return { ok: false, msg: 'اكتب اسمك من فضلك.' };
      if (!o.password || o.password.length < 8) return { ok: false, msg: 'كلمة المرور لازم تكون 8 أحرف على الأقل.' };
      var res = postSync('/auth/register', { name: o.name.trim(), email: email, password: o.password });
      if (!res.ok) return { ok: false, msg: res.error };
      fetchMe(); cache.attempts = null;
      return { ok: true };
    },
    login: function (email, password) {
      var res = postSync('/auth/login', { email: String(email || '').trim().toLowerCase(), password: password || '' });
      if (!res.ok) return { ok: false, msg: res.error };
      fetchMe(); cache.attempts = null;
      return { ok: true };
    },
    logout: function () {
      postSync('/auth/logout', {});
      me.user = null; me.studentId = null; me.loaded = false;
      cache.attempts = null;
    },
    current: function () { return API.me().user; },
    attempts: function () { return API.historySync(false); },
    addAttempt: function () { /* the server already stored it */ },
    clearAttempts: function () { /* history lives in SQLite now, not in the browser */ },
    seedDemo: function () { /* the demo history is seeded on the server */ },
    isServer: true
  };

  window.Store = Store;

  /* This deployment is a demo: say so, everywhere. */
  (function demoNotice() {
    function draw() {
      if (document.getElementById('demo-bar')) return;
      var bar = document.createElement('div');
      bar.id = 'demo-bar';
      bar.setAttribute('dir', 'rtl');
      bar.style.cssText = 'background:#1d2a4d;border-bottom:1px solid #2b3a63;color:#c7d2e5;' +
        'font:13px/1.6 system-ui,sans-serif;padding:7px 14px;text-align:center';
      bar.innerHTML = 'نسخة تجريبية: الحسابات والبيانات وهمية للعرض فقط. لا تُدخل بيانات حقيقية. ' +
        '<span style="opacity:.75">(حساب جاهز: demo@basira.example / basira-demo-2026)</span>';
      document.body.insertBefore(bar, document.body.firstChild);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', draw);
    else draw();
  })();

  /* The footer says data stays in the browser; with the server it does not. */
  (function fixFooter() {
    function patch() {
      var el = document.getElementById('site-footer');
      if (el && el.innerHTML.indexOf('كل البيانات تُحفظ في متصفحك فقط') >= 0) {
        el.innerHTML = el.innerHTML.replace('كل البيانات تُحفظ في متصفحك فقط.', 'البيانات والإجابات تُحفظ في قاعدة بيانات الخادم.');
      }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', patch);
    else patch();
    setTimeout(patch, 300);
  })();

  /* ---------- the quiz, driven by the engine ---------------------------- */
  API.serverQuiz = function (o) {
    var root = o.root, UI = o.UI, TITLES = o.titles || {};
    var mode = o.mode, concept = o.concept;
    var sid = API.studentId();
    var MAX = mode === 'concept' ? 6 : 10;
    var answers = [], current = null, busy = false, askedIds = {};

    if (!sid) {
      root.innerHTML = '<div class="page-head"><h1>الاختبارات</h1></div><div class="card"><p>سجّل الدخول أولًا لتحفظ إجاباتك على الخادم.</p><a class="btn" href="auth.html">دخول / حساب جديد</a></div>';
      return true;
    }

    function fail(err) {
      root.innerHTML = '<div class="page-head"><h1>الاختبارات</h1></div><div class="card"><p class="mut">تعذّر الوصول إلى الخادم: ' +
        UI.esc(err && err.message ? err.message : String(err)) + '</p></div>';
    }

    function load() {
      busy = true;
      root.innerHTML = '<p class="mut" style="padding:24px 0">جارٍ اختيار السؤال التالي من محرّك التعلّم…</p>';
      var qs = concept ? '?concept=' + encodeURIComponent(API.conceptToEngine(concept)) : '';
      API.get(API.base + '/students/' + sid + '/next' + qs).then(function (selection) {
        if (!selection || !selection.question) return wrapUp();
        if (askedIds[selection.question.id]) return wrapUp();
        current = selection;
        askedIds[selection.question.id] = true;
        busy = false;
        render();
      }).catch(fail);
    }

    function render() {
      var q = current.question;
      var pos = answers.length + 1;
      var input = q.answer_type === 'choice' && q.options && q.options.length
        ? '<div class="opts">' + q.options.map(function (opt, k) {
            return '<button class="opt" data-k="' + k + '">' + UI.mathBlock(opt.label || opt.value || opt.text || String(opt)) + '</button>';
          }).join('') + '</div>'
        : '<form class="answer-row" id="af"><input id="ans" inputmode="decimal" autocomplete="off" aria-label="إجابتك" placeholder="اكتب الإجابة" required><button class="btn" type="submit">تأكيد</button></form>';

      root.innerHTML =
        '<div class="qwrap"><div class="qtop"><span>' + UI.esc(TITLES[mode] || 'اختبار') +
        (mode === 'concept' && window.BASIRA_DATA.concepts.filter(function (c) { return c.id === concept; }).length
          ? ': ' + UI.esc(window.BASIRA_DATA.concepts.filter(function (c) { return c.id === concept; })[0].name) : '') +
        '</span><span>سؤال ' + pos + ' من ' + MAX + '</span></div>' +
        '<div class="meter" style="margin-bottom:18px"><i style="width:' + ((pos - 1) / MAX * 100) + '%"></i></div>' +
        (current.reason ? '<p class="why"><b>لماذا هذا السؤال:</b> ' + UI.esc(current.reason_ar || current.reason) + '</p>' : '') +
        '<div class="card qbox"><div class="prompt">' + UI.math(q.prompt) + '</div>' +
        (q.expression ? '<div class="expr">' + UI.mathBlock(q.expression) + '</div>' : '') + input +
        '<div class="hint"><button class="btn small ghost" id="hb">تلميح</button> <span id="ht"></span></div>' +
        '<div id="fb" aria-live="polite"></div></div></div>';

      document.getElementById('hb').onclick = function () { document.getElementById('ht').innerHTML = UI.rich(q.hint || ''); };
      if (q.answer_type === 'choice' && q.options && q.options.length) {
        Array.prototype.forEach.call(root.querySelectorAll('.opt'), function (b) {
          b.onclick = function () {
            var opt = q.options[+b.dataset.k];
            send(opt.value || opt.label || opt.text || String(opt));
          };
        });
      } else {
        document.getElementById('ans').focus();
        document.getElementById('af').onsubmit = function (e) {
          e.preventDefault();
          send(document.getElementById('ans').value);
        };
      }
    }

    function send(answer) {
      if (busy || !current) return;
      busy = true;
      var q = current.question;
      var fb = document.getElementById('fb');
      fb.innerHTML = '<p class="mut">جارٍ التصحيح على الخادم…</p>';
      API.post(API.base + '/students/' + sid + '/attempts', {
        question_id: q.id, answer: String(answer)
      }).then(function (res) {
        answers.push({ question: q, result: res });
        fb.innerHTML = verdictHtml(res);
        var next = document.getElementById('nx');
        if (next) next.onclick = function () {
          if (answers.length >= MAX) return wrapUp();
          load();
        };
      }).catch(function (err) {
        fb.innerHTML = '<p class="mut">تعذّر إرسال الإجابة: ' + UI.esc(err.message) + '</p>';
        busy = false;
      });
    }

    function verdictHtml(res) {
      var conf = res.diagnosis && res.diagnosis.confidence != null ? Math.round(res.diagnosis.confidence * 100) + '%' : '—';
      var head = res.correct
        ? '<div class="fb ok"><b>إجابة صحيحة.</b>'
        : '<div class="fb bad"><b>إجابة غير صحيحة.</b> نوع الخطأ: <b>' + UI.esc((res.diagnosis && res.diagnosis.label_ar) || 'غير محدد') +
          '</b> (ثقة ' + conf + ').';
      var note = !res.correct && res.diagnosis && res.diagnosis.primary && res.diagnosis.primary.note
        ? '<p>' + UI.esc(res.diagnosis.primary.note) + '</p>' : '';
      var steps = (!res.correct && res.feedback_ar)
        ? '<div class="steps"><p class="mut">الخطوات الصحيحة:</p><ol>' +
          res.feedback_ar.split('\n').filter(function (line) { return /^\d+\)/.test(line); })
            .map(function (line) { return '<li>' + UI.rich(line.replace(/^\d+\)\s*/, '')) + '</li>'; }).join('') +
          '</ol></div>' : '';
      var mastery = '<p class="mut" style="margin-top:10px">إتقان «' + UI.esc(res.concept_name_ar) + '»: ' +
        Math.round(res.mastery_before * 100) + '% → <b>' + Math.round(res.mastery_after * 100) + '%</b> (' + UI.esc(res.level_ar) + ')</p>';
      return head + note + steps + mastery +
        '<button class="btn" id="nx" style="margin-top:8px">' + (answers.length >= MAX ? 'إنهاء الجلسة' : 'السؤال التالي') + '</button></div>';
    }

    function wrapUp() {
      busy = true;
      cache.attempts = null;
      var right = answers.filter(function (a) { return a.result.correct; }).length;
      var codes = {};
      answers.forEach(function (a) {
        var code = a.result.diagnosis && a.result.diagnosis.code;
        if (code) codes[code] = (codes[code] || 0) + 1;
      });
      root.innerHTML = '<div class="page-head"><h1>انتهت الجلسة</h1><p>حُفظت كل إجابة في قاعدة البيانات، وحدّث المحرّك إتقانك بعد كل سؤال.</p></div>' +
        '<div class="card"><h3>النتيجة</h3><p>أجبت <b>' + right + '</b> من <b>' + answers.length + '</b> إجابة صحيحة.</p>' +
        (Object.keys(codes).length
          ? '<p class="mut">أنواع الأخطاء في هذه الجلسة: ' + Object.keys(codes).map(function (c) {
              var label = (window.BASIRA_DATA.errorTypes[API.errorToSite(c)] || {}).name || c;
              return UI.esc(label) + ' × ' + codes[c];
            }).join(' &nbsp; ') + '</p>'
          : '<p class="mut">لا أخطاء في هذه الجلسة.</p>') +
        '<div class="row" style="margin-top:16px"><a class="btn" href="map.html">خريطة الفهم</a> ' +
        '<a class="btn green" href="path.html">مسار التعلّم</a> ' +
        '<a class="btn ghost" href="progress.html">التقدم</a></div></div>';
      API.get(API.base + '/students/' + sid + '/path').then(function (path) {
        if (!path || !path.steps || !path.steps.length) return;
        var html = path.steps.map(function (step) {
          return '<li><b>' + UI.esc(step.concept_name_ar) + '</b> — ' + UI.esc(step.reason_text) +
            ' <span class="mut">(إتقان ' + Math.round(step.mastery * 100) + '% ← الهدف ' + Math.round(step.target * 100) + '%)</span></li>';
        }).join('');
        root.insertAdjacentHTML('beforeend', '<div class="card"><h3>مسارك الآن (نسخة ' + path.version + ')</h3><ul class="rpath">' + html + '</ul></div>');
      }).catch(function () {});
    }

    load();
    return true;
  };
})();
