/* Engine: question picking, rule-based error classification, mastery,
   gap analysis (prerequisite graph), learning path and progress metrics. Pure functions. */
(function () {
  var D = window.BASIRA_DATA;
  var C = {}, Qs = {};
  D.concepts.forEach(function (c) { C[c.id] = c; });
  D.questions.forEach(function (q) { Qs[q.id] = q; });

  var MASTERED = 0.7;           // score needed (with >= 2 answers) to count as mastered
  var DECAY = 0.8;              // recent answers weigh more
  var MIN_ANSWERS = 2;

  function toLatin(s) {
    return String(s).replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 0x660; })
      .replace(/[\u2212\u2013\u2014]/g, '-').replace(/\u066B/g, '.').replace(/\s+/g, '').replace(/^\+/, '');
  }

  /* ---- Error classifier -------------------------------------------------
     1. Multiple choice: every distractor was written to model one specific error,
        so the chosen option names the error (rule table inside questions.json).
     2. Typed answers: exact trap table first, then numeric heuristics. */
  function classify(q, given) {
    if (q.type === 'mcq') {
      var ok = given === q.answer;
      return { correct: ok, err: ok ? null : q.errors[given], text: q.options[given] };
    }
    var g = toLatin(given), a = toLatin(q.answer);
    if (g === a) return { correct: true, err: null, text: given };
    if (q.traps && q.traps[g]) return { correct: false, err: q.traps[g], text: given };
    var gn = parseFloat(g), an = parseFloat(a);
    if (isNaN(gn)) return { correct: false, err: 'concept', text: given || '(فارغ)' };
    if (gn === -an) return { correct: false, err: 'step', text: given };            // sign slip in a step
    if (Math.abs(gn - an) <= Math.max(2, Math.abs(an) * 0.1)) return { correct: false, err: 'arith', text: given };
    return { correct: false, err: 'concept', text: given };
  }

  /* ---- Mastery ---------------------------------------------------------- */
  function answersOf(attempts) {
    var out = [];
    attempts.forEach(function (at) { at.answers.forEach(function (a) { out.push({ a: a, ts: at.ts }); }); });
    out.sort(function (x, y) { return y.ts - x.ts; });   // newest first
    return out.map(function (o) { return o.a; });
  }

  function mastery(attempts) {
    var res = {};
    Object.keys(C).forEach(function (id) { res[id] = { id: id, n: 0, right: 0, score: null, status: 'untested', errors: {} }; });
    var seen = {};
    answersOf(attempts).forEach(function (a) {
      var m = res[a.concept]; if (!m) return;
      var k = seen[a.concept] = (seen[a.concept] || 0);
      var w = Math.pow(DECAY, k);
      m._w = (m._w || 0) + w; m._s = (m._s || 0) + w * (a.correct ? 1 : 0);
      seen[a.concept]++;
      m.n++; if (a.correct) m.right++;
      if (!a.correct && a.err) m.errors[a.err] = (m.errors[a.err] || 0) + 1;
    });
    Object.keys(res).forEach(function (id) {
      var m = res[id];
      if (m.n) {
        m.score = (m._s + 0.25) / (m._w + 0.5);        // light prior toward 0.5
        if (m.score < MASTERED) m.status = 'review';
        else m.status = m.n >= MIN_ANSWERS ? 'mastered' : 'probe';
      }
      delete m._w; delete m._s;
    });
    return res;
  }

  function prereqsDeep(id, acc) {
    acc = acc || [];
    C[id].prereqs.forEach(function (p) { if (acc.indexOf(p) < 0) { acc.push(p); prereqsDeep(p, acc); } });
    return acc;
  }
  function dependents(id) {
    return D.concepts.filter(function (c) { return c.prereqs.indexOf(id) >= 0; }).map(function (c) { return c.id; });
  }
  function depth(id) {
    var p = C[id].prereqs;
    return p.length ? 1 + Math.max.apply(null, p.map(depth)) : 0;
  }

  /* ---- Gap analysis ----------------------------------------------------
     A weak concept is not blamed on a prerequisite automatically. A prerequisite that is
     itself weak is a "likely cause". A prerequisite with little or no evidence is a
     "to test" item: the path asks a diagnostic question before any recommendation. */
  function analyze(attempts) {
    var m = mastery(attempts);
    var gaps = [];
    Object.keys(m).forEach(function (id) {
      if (m[id].status !== 'review') return;
      var causes = [], toTest = [];
      prereqsDeep(id).forEach(function (p) {
        if (m[p].status === 'review') causes.push(p);
        else if (m[p].status === 'untested' || m[p].status === 'probe') toTest.push(p);
      });
      causes.sort(function (a, b) { return depth(a) - depth(b); });
      gaps.push({ concept: id, causes: causes, toTest: toTest });
    });
    return { mastery: m, gaps: gaps, hasData: attempts.length > 0 };
  }

  /* ---- Learning path ---------------------------------------------------
     Needed = weak concepts + every non-mastered prerequisite beneath them.
     Ordered prerequisites-first (graph depth), weakest first inside a layer. */
  function buildPath(an) {
    var m = an.mastery, need = {};
    an.gaps.forEach(function (g) {
      need[g.concept] = true;
      prereqsDeep(g.concept).forEach(function (p) { if (m[p].status !== 'mastered') need[p] = true; });
    });
    var ids = Object.keys(need);
    // concepts not yet tested at all come after the weak ones
    if (!ids.length) {
      ids = Object.keys(m).filter(function (id) { return m[id].status === 'untested' || m[id].status === 'probe'; });
    }
    ids.sort(function (a, b) {
      var d = depth(a) - depth(b); if (d) return d;
      return (m[a].score == null ? .5 : m[a].score) - (m[b].score == null ? .5 : m[b].score);
    });
    return ids.map(function (id, i) {
      var st = m[id], kind = st.status === 'review' ? 'review' : 'probe';
      var gap = an.gaps.filter(function (g) { return g.concept === id; })[0];
      var why;
      if (kind === 'review') {
        var top = Object.keys(st.errors).sort(function (a, b) { return st.errors[b] - st.errors[a]; })[0];
        why = 'ظهرت أخطاء في هذا المفهوم' + (top ? ' وأكثرها: ' + D.errorTypes[top].name : '') + '.';
        if (gap && gap.causes.length) why += ' ومن الأسباب المحتملة ضعف في: ' + gap.causes.map(function (c) { return C[c].name; }).join('، ') + '.';
      } else {
        var dep = dependents(id).filter(function (d) { return m[d].status === 'review'; });
        why = dep.length
          ? 'لم نختبر هذا المفهوم بما يكفي، وقد يكون سببًا في صعوبة: ' + dep.map(function (d) { return C[d].name; }).join('، ') + '. نختبره قبل أن نحكم.'
          : 'أسئلة قليلة سابقة. نحتاج اختبارًا إضافيًا لتأكيد الإتقان.';
      }
      return { n: i + 1, concept: id, kind: kind, why: why, score: st.score, status: st.status };
    });
  }

  /* ---- Question picking ------------------------------------------------ */
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  function pick(mode, attempts, opt) {
    opt = opt || {};
    var m = mastery(attempts), all = D.questions, chosen = [];
    var last = {};   // qid -> last correct?
    attempts.forEach(function (at) { at.answers.forEach(function (a) { last[a.qid] = a.correct; }); });

    if (mode === 'placement') {
      // two questions per concept: one easier, one harder, so the first test already shows the shape of the gaps
      Object.keys(C).forEach(function (id) {
        var qs = all.filter(function (q) { return q.concept === id; }).sort(function (a, b) { return a.level - b.level; });
        chosen.push(qs[0], qs[qs.length - 1]);
      });
      return shuffle(chosen);
    }
    var n = opt.count || (mode === 'concept' ? 6 : 10);
    var pool = all;
    if (mode === 'concept') pool = all.filter(function (q) { return q.concept === opt.concept; });
    var scored = pool.map(function (q) {
      var s = m[q.concept].score;
      var weight = s == null ? 0.7 : (1 - s);                               // weak concepts first
      var gapWeak = prereqsDeep(q.concept).some(function (p) { return m[p].status === 'review'; });
      if (mode === 'adaptive' && m[q.concept].status !== 'review' && gapWeak) weight += 0.1;
      if (mode === 'adaptive' && m[q.concept].status === 'mastered') weight *= 0.4;
      var target = s == null ? 2 : (s < 0.4 ? 1.5 : s < 0.7 ? 2.5 : 3.5);   // adapt difficulty
      var seen = last[q.id];
      var pen = seen === true ? 0.8 : seen === false ? -0.15 : 0;         // retest mistakes, skip mastered items
      return { q: q, s: weight - Math.abs(q.level - target) * 0.12 - pen + Math.random() * 0.25 };
    }).sort(function (a, b) { return b.s - a.s; });
    var per = {}, cap = mode === 'concept' ? 99 : 3;
    scored.forEach(function (o) {
      if (chosen.length >= n) return;
      per[o.q.concept] = (per[o.q.concept] || 0) + 1;
      if (per[o.q.concept] <= cap) chosen.push(o.q);
    });
    return shuffle(chosen);
  }

  /* ---- Progress metrics ------------------------------------------------ */
  function sessionStats(attempts) {
    return attempts.map(function (at) {
      var r = at.answers.filter(function (a) { return a.correct; }).length;
      return { id: at.id, ts: at.ts, mode: at.mode, demo: !!at.demo, total: at.answers.length, right: r, pct: at.answers.length ? Math.round(100 * r / at.answers.length) : 0 };
    });
  }
  function errorCounts(attempts) {
    var c = {};
    attempts.forEach(function (at) { at.answers.forEach(function (a) { if (!a.correct && a.err) c[a.err] = (c[a.err] || 0) + 1; }); });
    return c;
  }
  /* improvement per concept: accuracy in the first session that included it vs the latest one */
  function improvement(attempts) {
    var out = {};
    Object.keys(C).forEach(function (id) {
      var accs = [];
      attempts.forEach(function (at) {
        var a = at.answers.filter(function (x) { return x.concept === id; });
        if (a.length) accs.push(Math.round(100 * a.filter(function (x) { return x.correct; }).length / a.length));
      });
      if (accs.length >= 2) out[id] = { first: accs[0], latest: accs[accs.length - 1], sessions: accs.length };
    });
    return out;
  }
  function overall(m) {
    var vals = Object.keys(m).filter(function (id) { return m[id].score != null; }).map(function (id) { return m[id].score; });
    return vals.length ? Math.round(100 * vals.reduce(function (a, b) { return a + b; }, 0) / vals.length) : null;
  }

  window.Engine = {
    data: D, concepts: C, questions: Qs, classify: classify, mastery: mastery, analyze: analyze,
    buildPath: buildPath, pick: pick, shuffle: shuffle, prereqsDeep: prereqsDeep, dependents: dependents,
    depth: depth, sessionStats: sessionStats, errorCounts: errorCounts, improvement: improvement, overall: overall,
    MASTERED: MASTERED
  };
})();
