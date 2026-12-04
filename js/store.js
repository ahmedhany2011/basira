/* Store: accounts, session and attempts, all in localStorage (no server). */
(function () {
  var K_USERS = 'basira.users', K_SESSION = 'basira.session', K_ATT = 'basira.attempts.';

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
      return { ok: true };
    },
    login: function (email, password) {
      var users = read(K_USERS, {});
      var u = users[norm(email)];
      if (!u || u.pass !== hash(password || '')) return { ok: false, msg: 'البريد أو كلمة المرور غير صحيحة.' };
      write(K_SESSION, u.email);
      return { ok: true };
    },
    logout: function () { try { localStorage.removeItem(K_SESSION); } catch (e) {} },
    current: function () {
      var email = read(K_SESSION, null);
      if (!email) return null;
      return read(K_USERS, {})[email] || null;
    },
    attempts: function () {
      var u = Store.current();
      return u ? read(K_ATT + u.email, []) : [];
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
       Marked mode:'demo' so the UI can say it is not a real student. */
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
      var pref = { order: 'order', frac: 'law', algfrac: 'law', lineq: 'step', powlaws: 'law', alg: 'law' };
      var day = 86400000, now = Date.now(), list = [];
      prof.forEach(function (p, si) {
        var cnt = {}, k = si === 0 ? 3 : 2;
        var picks = Q.filter(function (q, i) {
          cnt[q.concept] = (cnt[q.concept] || 0) + 1;
          return (cnt[q.concept] + si) % 5 < k;
        });
        var answers = picks.map(function (q) {
          var ok = rnd() < p[q.concept], given, err = null;
          if (q.type === 'mcq') {
            if (ok) given = q.answer;
            else {
              var wrong = q.options.map(function (_, i) { return i; }).filter(function (i) { return i !== q.answer; });
              var pf = wrong.filter(function (i) { return q.errors[i] === pref[q.concept]; });
              var from = (pf.length && rnd() < .7) ? pf : wrong;
              given = from[Math.floor(rnd() * from.length)];
              err = q.errors[given];
            }
            return { qid: q.id, concept: q.concept, correct: ok, given: q.options[given], err: err };
          }
          var traps = Object.keys(q.traps);
          if (ok) return { qid: q.id, concept: q.concept, correct: true, given: q.answer, err: null };
          var g = traps[Math.floor(rnd() * traps.length)];
          return { qid: q.id, concept: q.concept, correct: false, given: g, err: q.traps[g] };
        });
        list.push({ id: 'demo' + si, ts: now - (3 - si) * 2 * day, mode: si === 0 ? 'placement' : 'adaptive', demo: true, answers: answers });
      });
      try { localStorage.setItem(K_ATT + u.email, JSON.stringify(list)); } catch (e) {}
    }
  };
  window.Store = Store;
})();
