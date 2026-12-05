/* Store: accounts, session and attempts, all in localStorage (no server). */
(function () {
  var K_USERS = 'basira.users', K_SESSION = 'basira.session', K_ATT = 'basira.attempts.';
  var K_REMEMBER = 'basira.remember';
  var LEGACY = { step: 'sign' };   // answers saved by the first version of the site

  /* The session lives in localStorage and in a long-lived cookie, so it survives reloads,
     return visits and the cases where one of the two stores is unavailable or cleared.
     Logout clears both, plus the remembered address. */
  var COOKIE = 'basira_session';
  function cookieSet(name, value, days) {
    try {
      if (typeof document === 'undefined') return;
      var d = new Date(Date.now() + days * 864e5).toUTCString();
      document.cookie = name + '=' + encodeURIComponent(value) + '; expires=' + d + '; path=/; SameSite=Lax';
    } catch (e) {}
  }
  function cookieGet(name) {
    try {
      if (typeof document === 'undefined') return null;
      var parts = (document.cookie || '').split(';');
      for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].trim().split('=');
        if (kv[0] === name) return decodeURIComponent(kv.slice(1).join('='));
      }
    } catch (e) {}
    return null;
  }
  function cookieDel(name) { cookieSet(name, '', -1); }
  function sessionEmail() {
    var v = read(K_SESSION, null);
    if (v) return v;
    var c = cookieGet(COOKIE);
    if (c) { write(K_SESSION, c); return c; }   // cookie outlived localStorage: restore it
    return null;
  }

  function read(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  // Demo-grade hash only. A real deployment would hash on a server.
  function hash(s) {
    var h1 = 0x811c9dc5, h2 = 5381;
    for (var i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0;
      h2 = (Math.imul(h2, 33) + s.charCodeAt(i)) >>> 0;
    }
    return h1.toString(16) + h2.toString(16);
  }
  function norm(email) { return String(email || '').trim().toLowerCase(); }

  /* Answers saved before step-based analysis carry no step, no confidence and the retired
     "step" code. Bring them to the current shape so old attempts keep working. */
  function migrate(list) {
    var changed = false;
    (list || []).forEach(function (at) {
      (at.answers || []).forEach(function (a) {
        if (a.err && LEGACY[a.err]) { a.err = LEGACY[a.err]; changed = true; }
        if (a.confidence === undefined) { a.confidence = a.correct ? 'high' : 'low'; changed = true; }
        if (a.step === undefined) { a.step = null; changed = true; }
        if (a.basis === undefined) { a.basis = 'answer'; changed = true; }
        if (a.prereqConfirmed === undefined) { a.prereqConfirmed = null; changed = true; }
        if (a.prereqRuledOut === undefined) { a.prereqRuledOut = null; changed = true; }
      });
    });
    return { list: list || [], changed: changed };
  }

  var Store = {
    register: function (o) {
      var users = read(K_USERS, {});
      var email = norm(o.email);
      if (!/^\S+@\S+\.\S+$/.test(email)) return { ok: false, msg: 'البريد الإلكتروني غير صحيح.' };
      if (!o.name || o.name.trim().length < 2) return { ok: false, msg: 'اكتب اسمك من فضلك.' };
      if (!o.password || o.password.length < 6) return { ok: false, msg: 'كلمة المرور لازم تكون 6 أحرف على الأقل.' };
      if (users[email]) return { ok: false, msg: 'هذا البريد مسجّل بالفعل. جرّب تسجيل الدخول.' };
      users[email] = { name: o.name.trim(), email: email, grade: o.grade || '1', focus: o.focus || 'lineq', pass: hash(o.password), created: Date.now() };
      if (!write(K_USERS, users)) return { ok: false, msg: 'تعذّر الحفظ في المتصفح (التخزين المحلي غير متاح).' };
      write(K_SESSION, email);
      write(K_REMEMBER, email);
      cookieSet(COOKIE, email, 365);
      return { ok: true };
    },
    login: function (email, password) {
      var users = read(K_USERS, {});
      var u = users[norm(email)];
      if (!u || u.pass !== hash(password || '')) return { ok: false, msg: 'البريد أو كلمة المرور غير صحيحة.' };
      write(K_SESSION, u.email);
      write(K_REMEMBER, u.email);
      cookieSet(COOKIE, u.email, 365);
      return { ok: true };
    },
    logout: function () {
      try { localStorage.removeItem(K_SESSION); localStorage.removeItem(K_REMEMBER); } catch (e) {}
      cookieDel(COOKIE);
    },
    /* The address to prefill on the sign-in form after a logout, if the account still exists. */
    remembered: function () {
      var email = read(K_REMEMBER, null) || cookieGet(COOKIE);
      if (!email) return null;
      return read(K_USERS, {})[email] ? email : null;
    },
    current: function () {
      var email = sessionEmail();
      if (!email) return null;
      return read(K_USERS, {})[email] || null;
    },
    attempts: function () {
      var u = Store.current();
      if (!u) return [];
      var m = migrate(read(K_ATT + u.email, []));
      if (m.changed) write(K_ATT + u.email, m.list);
      return m.list;
    },
    addAttempt: function (a) {
      var u = Store.current(); if (!u) return;
      var list = read(K_ATT + u.email, []);
      a.id = 'a' + Date.now();
      list.push(a);
      write(K_ATT + u.email, list);
    },
    clearAttempts: function () {
      var u = Store.current(); if (!u) return;
      try { localStorage.removeItem(K_ATT + u.email); } catch (e) {}
    },
    /* Demo data: three scripted sessions so the analysis pages have something to show.
       Marked mode:'demo' so the UI can say it is not a real student.
       Each wrong answer carries the step a student would have pointed at, and the
       diagnostic outcome that followed, so the new analysis pages have real evidence to read. */
    seedDemo: function () {
      var u = Store.current(); if (!u) return;
      var Q = window.BASIRA_DATA.questions;
      var seed = 7;
      function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
      // chance of a correct answer per concept, per session
      var prof = [
        { arith: .9, order: .45, frac: .3, pow: .8, powlaws: .5, alg: .6, algfrac: .15, lineq: .25 },
        { arith: .95, order: .7, frac: .4, pow: .9, powlaws: .7, alg: .7, algfrac: .2, lineq: .35 },
        { arith: .95, order: .85, frac: .6, pow: .9, powlaws: .85, alg: .8, algfrac: .3, lineq: .5 }
      ];
      // the error a student of this profile tends to make on this concept
      var pref = {
        arith: ['sign', 'arith'], order: ['order', 'arith'], frac: ['law', 'arith'],
        pow: ['law', 'concept'], powlaws: ['law', 'concept'], alg: ['law', 'sign'],
        algfrac: ['law', 'concept'], lineq: ['sign', 'law']
      };
      // concepts added after the demo script was written get a middle score and a default error mix
      var DEF = ['concept', 'arith'];
      function prefOf(id) { return pref[id] || DEF; }
      var CON = window.BASIRA_DATA.concepts, pre = {};
      CON.forEach(function (c) { pre[c.id] = c.prereqs; });
      var day = 86400000, now = Date.now(), list = [];
      prof.forEach(function (p, si) {
        var cnt = {}, k = si === 0 ? 3 : 2;
        var picks = Q.filter(function (q) {
          cnt[q.concept] = (cnt[q.concept] || 0) + 1;
          return (cnt[q.concept] + si) % 5 < k;
        });
        var answers = picks.map(function (q) {
          var ok = rnd() < (p[q.concept] != null ? p[q.concept] : 0.55), given, err = null, a;
          if (q.type === 'mcq') {
            if (ok) given = q.answer;
            else {
              var wrong = q.options.map(function (_, i) { return i; }).filter(function (i) { return i !== q.answer; });
              var pf = wrong.filter(function (i) { return q.errors[i] === prefOf(q.concept)[0]; });
              var from = (pf.length && rnd() < .7) ? pf : wrong;
              given = from[Math.floor(rnd() * from.length)];
              err = q.errors[given];
            }
            a = { qid: q.id, concept: q.concept, correct: ok, given: q.options[given], err: err };
          } else {
            var traps = Object.keys(q.traps);
            if (ok) { given = q.answer; err = null; }
            else { given = traps[Math.floor(rnd() * traps.length)]; err = q.traps[given]; }
            a = { qid: q.id, concept: q.concept, correct: ok, given: given, err: err };
          }
          if (ok) { a.confidence = 'high'; a.basis = 'answer'; a.step = null; a.prereqConfirmed = null; a.prereqRuledOut = null; return a; }

          // a weak prerequisite drags the concept down: that is what a diagnostic would confirm
          var weakPre = (pre[q.concept] || []).filter(function (x) { return p[x] != null && p[x] < .5; });
          var asPrereq = weakPre.length && rnd() < .55;
          var kinds = prefOf(q.concept);
          var stepIdx = null;
          if (!asPrereq && rnd() < .75) {
            for (var i = 0; i < q.steps.length; i++) { if (q.steps[i].kind === err) { stepIdx = i; break; } }
            if (stepIdx == null) stepIdx = q.steps.length > 1 ? 1 : 0;
          }
          var st = stepIdx == null ? null : q.steps[stepIdx];
          a.step = st ? { index: stepIdx, id: st.id, text: st.text, math: st.math, kind: st.kind, source: 'list' } : null;
          a.hypothesis = asPrereq ? (kinds[0]) : err;
          if (asPrereq) {
            var t = weakPre[Math.floor(rnd() * weakPre.length)];
            a.err = 'prereq';
            a.confidence = 'high';
            a.basis = a.step ? 'step' : 'answer';
            a.prereqConfirmed = t;
            a.prereqRuledOut = null;
            a.diag = { concept: t, qid: null, correct: false, reason: 'prereq' };
          } else {
            a.err = err || 'undetermined';
            a.confidence = a.step ? 'high' : (err ? 'medium' : 'low');
            a.basis = a.step ? 'step' : 'answer';
            a.prereqConfirmed = null;
            a.prereqRuledOut = (pre[q.concept] || []).length && !weakPre.length ? (pre[q.concept] || [])[0] : null;
            a.diag = a.prereqRuledOut ? { concept: a.prereqRuledOut, qid: null, correct: true, reason: 'prereq' } : null;
          }
          return a;
        });
        list.push({ id: 'demo' + si, ts: now - (3 - si) * 2 * day, mode: si === 0 ? 'placement' : 'adaptive', demo: true, answers: answers });
      });
      try { localStorage.setItem(K_ATT + u.email, JSON.stringify(list)); } catch (e) {}
    }
  };
  window.Store = Store;
})();
