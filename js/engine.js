/* Engine: question picking, step-based error classification, diagnostic follow-ups,
   mastery, gap analysis (prerequisite graph), learning path and progress metrics. Pure functions. */
(function () {
  var D = window.BASIRA_DATA;
  var C = {}, Qs = {};
  D.concepts.forEach(function (c) { C[c.id] = c; });
  D.questions.forEach(function (q) { Qs[q.id] = q; });

  var MASTERED = 0.7;           // score needed (with >= 2 answers) to count as mastered
  var DECAY = 0.8;              // recent answers weigh more
  var MIN_ANSWERS = 2;

  /* Codes saved by the first version of the site. "step" meant "a step in the solution went
     wrong", which is now split into sign slips and the other types. */
  var LEGACY = { step: 'sign' };
  function normErr(e) { if (!e) return null; return LEGACY[e] || e; }

  function toLatin(s) {
    return String(s).replace(/[\u0660-\u0669]/g, function (d) { return d.charCodeAt(0) - 0x660; })
      .replace(/[\u2212\u2013\u2014]/g, '-').replace(/\u066B/g, '.').replace(/\s+/g, '').replace(/^\+/, '');
  }

  /* ---- Evidence from the final answer alone ----------------------------
     Strength says how much one answer can prove:
     medium  the wrong option (or typed trap) was authored to model one specific error
     low     the answer is only "not the right one"; nothing about the cause */
  function answerGuess(q, given) {
    if (q.type === 'mcq') {
      if (given === q.answer) return { correct: true, err: null, strength: 'high' };
      var e = q.errors ? normErr(q.errors[given]) : null;
      return { correct: false, err: e || null, strength: e ? 'medium' : 'low' };
    }
    var g = toLatin(given), a = toLatin(q.answer);
    if (g === a) return { correct: true, err: null, strength: 'high' };
    if (q.traps && q.traps[g]) return { correct: false, err: normErr(q.traps[g]), strength: 'medium' };
    var gn = parseFloat(g), an = parseFloat(a);
    if (isNaN(gn)) return { correct: false, err: null, strength: 'low' };
    if (gn === -an) return { correct: false, err: 'sign', strength: 'medium' };
    if (Math.abs(gn - an) <= Math.max(2, Math.abs(an) * 0.1)) return { correct: false, err: 'arith', strength: 'medium' };
    return { correct: false, err: null, strength: 'low' };
  }

  /* ---- Step matching for a step the student typed themselves ------------ */
  function matchStep(q, raw) {
    var s = String(raw || '').trim();
    if (!s || !q.steps) return null;
    // a bare step reference ("2", "الخطوة ٢") first; anything else is matched as text
    var latin = s.replace(/[\u0660-\u0669]/g, function (d) { return String.fromCharCode(d.charCodeAt(0) - 0x660 + 48); });
    var ref = /^(?:الخطوة|خطوة|step)?\s*(\d{1,2})\s*$/i.exec(latin);
    if (ref) {
      var k = parseInt(ref[1], 10) - 1;
      return q.steps[k] ? k : null;
    }
    var norm = function (t) { return String(t || '').replace(/[\s()（）]/g, ''); };
    var n = norm(s);
    for (var i = 0; i < q.steps.length; i++) {
      var st = q.steps[i];
      if (st.text && n && (n.indexOf(norm(st.text)) >= 0 || norm(st.text).indexOf(n) >= 0)) return i;
      if (st.math && n && n.indexOf(norm(st.math)) >= 0) return i;
    }
    return null;
  }

  /* ---- Classification: the named step decides the type, the answer backs it up
     stepPick = {index:Number|null, source:'list'|'typed'|'none', note:String} */
  function classify(q, given, stepPick) {
    var base = answerGuess(q, given);
    var pick = stepPick || { index: null, source: 'none' };
    var step = (pick.index != null && q.steps && q.steps[pick.index]) ? q.steps[pick.index] : null;

    if (base.correct) {
      return { correct: true, err: null, confidence: 'high', basis: 'answer', step: null,
               hypothesis: null, stepSource: 'none', note: pick.note || null };
    }

    var err = null, conf = 'low', basis = 'answer', agree = null;
    if (step) {
      err = step.kind;
      basis = 'step';
      if (base.err) { agree = base.err === err; conf = agree ? 'high' : 'medium'; }
      else conf = 'medium';
      // a sign trap inside an arithmetic step is still a sign error
      if (step.kind === 'arith' && base.err === 'sign') { err = 'sign'; agree = true; conf = 'high'; }
    } else {
      err = base.err;
      conf = base.strength === 'medium' ? 'medium' : 'low';
    }
    var hyp = err;
    if (!err || conf === 'low') err = 'undetermined';
    return {
      correct: false, err: err, confidence: conf, basis: basis, agree: agree, hypothesis: hyp,
      step: step ? { index: pick.index, id: step.id, text: step.text, math: step.math, kind: step.kind, source: pick.source } : null,
      stepSource: pick.source, note: pick.note || null
    };
  }

  /* ---- Diagnostic follow-up -------------------------------------------
     A wrong answer is only the surface. When the classification is uncertain, or the error
     type is one a prerequisite weakness would explain, one short question on the closest
     unmastered prerequisite either confirms the gap or rules it out.
     A prerequisite that is already mastered is ruled out from existing evidence, no new question. */
  function diagnostic(q, res, mastery, attempts, session) {
    if (!res || res.correct) return null;
    var deep = prereqsDeep(q.concept);
    if (!deep.length) return null;
    var explainable = ['concept', 'law', 'order', 'sign', 'undetermined'].indexOf(res.err) >= 0;
    if (!explainable) return null;
    var open = deep.filter(function (p) { return mastery[p].status !== 'mastered'; });
    if (!open.length) return { skipped: 'prereq-mastered', concepts: deep };
    open.sort(function (a, b) {
      if (depth(a) !== depth(b)) return depth(b) - depth(a);     // closest prerequisite first
      var sa = mastery[a].score == null ? 0.5 : mastery[a].score;
      var sb = mastery[b].score == null ? 0.5 : mastery[b].score;
      return sa - sb;                                          // then the weakest
    });
    var target = open[0];
    // this session already tested that prerequisite: reuse the answer instead of asking again
    if (session && session.results && session.results[target] !== undefined) {
      return { concept: target, reuse: true, correct: session.results[target], reason: 'reuse' };
    }
    var asked = (session && session.asked) || {};
    var pool = D.questions.filter(function (x) { return x.concept === target && x.type === 'mcq' && !asked[x.id]; });
    if (!pool.length) pool = D.questions.filter(function (x) { return x.concept === target && x.type === 'mcq'; });
    if (!pool.length) return null;
    var seen = {};
    (attempts || []).forEach(function (at) { at.answers.forEach(function (a) { seen[a.qid] = (seen[a.qid] || 0) + 1; }); });
    pool.sort(function (a, b) {
      var la = seen[a.id] || 0, lb = seen[b.id] || 0;
      if (la !== lb) return la - lb;                            // ask something not already answered
      return a.level - b.level;                                 // easiest first
    });
    return { concept: target, question: pool[0], reason: res.confidence === 'low' ? 'uncertain' : 'prereq' };
  }

  /* Fold the diagnostic answer into the verdict. */
  function resolve(res, diag, correct) {
    var out = { err: res.err, confidence: res.confidence, basis: res.basis, step: res.step,
                hypothesis: res.hypothesis, prereqConfirmed: null, prereqRuledOut: null,
                diagSkipped: null, also: null };
    if (!diag) return out;
    if (diag.skipped) { out.diagSkipped = diag.skipped; return out; }
    if (diag.reuse) {
      // a diagnostic answered earlier in the session is weaker evidence about THIS answer:
      // it marks the prerequisite gap, but does not overwrite a type the student pointed at.
      if (!diag.correct) {
        out.prereqConfirmed = diag.concept;
        if (res.confidence === 'low' || res.err === 'undetermined') { out.err = 'prereq'; out.confidence = 'high'; }
      } else {
        out.prereqRuledOut = diag.concept;
        if (res.confidence === 'low') out.err = 'undetermined'; else out.confidence = 'high';
      }
      return out;
    }
    if (!correct) {
      out.also = res.err === 'undetermined' ? null : res.err;
      out.err = 'prereq';
      out.confidence = 'high';
      out.prereqConfirmed = diag.concept;
    } else {
      out.prereqRuledOut = diag.concept;
      if (res.confidence === 'low') { out.err = 'undetermined'; }
      else { out.confidence = 'high'; }
    }
    return out;
  }

  /* ---- Mastery ---------------------------------------------------------- */
  function answersOf(attempts) {
    var out = [];
    // newest first: later attempts first, and inside an attempt the last answer first
    attempts.forEach(function (at) {
      at.answers.forEach(function (a, k) { out.push({ a: a, ts: at.ts, k: k }); });
    });
    out.sort(function (x, y) { return (y.ts - x.ts) || (y.k - x.k); });
    return out.map(function (o) { return o.a; });
  }

  function mastery(attempts) {
    var res = {};
    Object.keys(C).forEach(function (id) {
      res[id] = { id: id, n: 0, right: 0, score: null, status: 'untested', errors: {},
                  prereqGaps: {}, undetermined: 0, confirmedWeak: 0 };
    });
    var seen = {};
    answersOf(attempts).forEach(function (a) {
      var m = res[a.concept]; if (!m) return;
      var k = seen[a.concept] = (seen[a.concept] || 0);
      var w = Math.pow(DECAY, k);
      m._w = (m._w || 0) + w; m._s = (m._s || 0) + w * (a.correct ? 1 : 0);
      seen[a.concept]++;
      m.n++; if (a.correct) m.right++;
      var e = normErr(a.err);
      if (!a.correct && e) {
        m.errors[e] = (m.errors[e] || 0) + 1;
        if (e === 'undetermined') m.undetermined++;
      }
      if (a.prereqConfirmed) {
        m.prereqGaps[a.prereqConfirmed] = (m.prereqGaps[a.prereqConfirmed] || 0) + 1;
        if (res[a.prereqConfirmed]) res[a.prereqConfirmed].confirmedWeak = (res[a.prereqConfirmed].confirmedWeak || 0) + 1;
      }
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
  function byDepth(a, b) { return depth(a) - depth(b); }

  /* ---- Gap analysis ----------------------------------------------------
     A weak concept is not blamed on a prerequisite automatically. Three kinds of evidence:
     confirmed  a diagnostic question on that prerequisite was answered wrongly for this concept
     suspected  the prerequisite is itself weak on its own answers, but nothing links it yet
     toTest     the prerequisite has little or no evidence: ask before recommending anything */
  function analyze(attempts) {
    var m = mastery(attempts), gaps = [];
    Object.keys(m).forEach(function (id) {
      // a concept is also a gap when a diagnostic question on it was failed,
      // even if its own answers look fine
      if (m[id].status !== 'review' && !m[id].confirmedWeak) return;
      var confirmed = [], suspected = [], toTest = [];
      prereqsDeep(id).forEach(function (p) {
        if ((m[id].prereqGaps[p] || 0) > 0) confirmed.push(p);
        else if (m[p].status === 'review') suspected.push(p);
        else if (m[p].status === 'untested' || m[p].status === 'probe') toTest.push(p);
      });
      confirmed.sort(byDepth); suspected.sort(byDepth); toTest.sort(byDepth);
      gaps.push({ concept: id, confirmed: confirmed, suspected: suspected,
                  causes: confirmed.concat(suspected), toTest: toTest,
                  weakByDiagnostic: m[id].status !== 'review',
                  undetermined: m[id].undetermined || 0 });
    });
    return { mastery: m, gaps: gaps, hasData: attempts.length > 0 };
  }

  /* ---- Learning path ---------------------------------------------------
     Needed = weak concepts + every non-mastered prerequisite beneath them.
     A prerequisite confirmed by a diagnostic becomes a repair step, not a guess. */
  function buildPath(an) {
    var m = an.mastery, need = {}, repair = {}, why = {};
    an.gaps.forEach(function (g) {
      need[g.concept] = true;
      // a prerequisite a diagnostic confirmed is always a repair step, whatever its own score says
      g.confirmed.forEach(function (p) { repair[p] = g.concept; need[p] = true; });
      prereqsDeep(g.concept).forEach(function (p) { if (m[p].status !== 'mastered') need[p] = true; });
    });
    var ids = Object.keys(need);
    if (!ids.length) {
      ids = Object.keys(m).filter(function (id) { return m[id].status === 'untested' || m[id].status === 'probe'; });
    }
    ids.sort(function (a, b) {
      var d = depth(a) - depth(b); if (d) return d;
      var ra = repair[a] ? 1 : 0, rb = repair[b] ? 1 : 0;
      if (ra !== rb) return rb - ra;                                   // confirmed repairs first
      var sa = m[a].score == null ? .5 : m[a].score, sb = m[b].score == null ? .5 : m[b].score;
      if (Math.abs(sa - sb) > 0.05) return sa - sb;                    // then the weakest
      return (m[b].undetermined || 0) - (m[a].undetermined || 0);      // then what we understand least
    });
    return ids.map(function (id, i) {
      var st = m[id];
      var kind = repair[id] ? 'repair' : (st.status === 'review' || st.confirmedWeak ? 'review' : 'probe');
      var gap = an.gaps.filter(function (g) { return g.concept === id; })[0];
      var text;
      if (kind === 'repair') {
        text = 'أكد سؤال التشخيص أن هذا المفهوم سبب مباشر للصعوبة في ' + C[repair[id]].name + '. نبدأ بإصلاح الأساس قبل الانتقال.';
      } else if (kind === 'review') {
        var top = Object.keys(st.errors).sort(function (a, b) { return st.errors[b] - st.errors[a]; })[0];
        text = 'ظهرت أخطاء في هذا المفهوم';
        if (top === 'prereq') text += '، وأكثرها كان بسبب فجوة في أساس أسبق';
        else if (top) text += ' وأكثرها: ' + D.errorTypes[top].name;
        text += '.';
        if (gap && gap.confirmed.length) text += ' ومن الأسباب المؤكدة ضعف في: ' + gap.confirmed.map(function (c) { return C[c].name; }).join('، ') + '.';
        if (gap && gap.suspected.length) text += ' ومن الأسباب المحتملة ضعف في: ' + gap.suspected.map(function (c) { return C[c].name; }).join('، ') + '.';
        if (gap && gap.undetermined) text += ' (' + gap.undetermined + ' خطأ لم نحدد نوعه بعد.)';
      } else {
        var dep = dependents(id).filter(function (d) { return m[d].status === 'review'; });
        text = dep.length
          ? 'لم نختبر هذا المفهوم بما يكفي، وقد يكون سببًا في صعوبة: ' + dep.map(function (d) { return C[d].name; }).join('، ') + '. نختبره قبل أن نحكم.'
          : 'أسئلة قليلة سابقة. نحتاج اختبارًا إضافيًا لتأكيد الإتقان.';
      }
      return { n: i + 1, concept: id, kind: kind, why: text, score: st.score, status: st.status };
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
      // one question per concept, at the middle difficulty, so the first test maps every concept without getting long
      Object.keys(C).forEach(function (id) {
        var qs = all.filter(function (q) { return q.concept === id; }).sort(function (a, b) { return a.level - b.level; });
        if (qs.length) chosen.push(qs[Math.floor((qs.length - 1) / 2)]);
      });
      return shuffle(chosen);
    }
    if (mode === 'level') {
      // a practice set at the band and difficulty the student picked; widen by one level if that slice is thin
      var band = opt.band, lvl = opt.level, want = opt.count || 8;
      var byBand = all.filter(function (q) { return !band || q.band === band; });
      var near = byBand.filter(function (q) { return !lvl || q.level === lvl; });
      if (near.length < want) near = byBand.filter(function (q) { return !lvl || Math.abs(q.level - lvl) <= 1; });
      if (near.length < want) near = byBand.length ? byBand : all;
      return shuffle(near).slice(0, want);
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

  /* ---- Adaptive assessment --------------------------------------------
     The next question is chosen from the evidence so far, not from a fixed list:
       1. an error whose type is still unclear gets another question on that concept
       2. a prerequisite confirmed by a diagnostic gets measured directly
       3. otherwise the learning path order decides, weakest first
     Difficulty is targeted at the student's current score for that concept. */
  function targetLevel(score) {
    if (score == null) return 2;
    if (score < 0.35) return 1;
    if (score < 0.55) return 2;
    if (score < 0.75) return 3;
    return 4;
  }
  function chooseQuestion(concept, score, asked) {
    var pool = D.questions.filter(function (q) { return q.concept === concept && !asked[q.id]; });
    if (!pool.length) return null;
    var t = targetLevel(score);
    pool.sort(function (a, b) {
      var da = Math.abs(a.level - t), db = Math.abs(b.level - t);
      if (da !== db) return da - db;
      return a.level - b.level;
    });
    return pool[0];
  }

  function nextAdaptive(input) {
    input = input || {};
    var session = input.session || [], max = input.max || 10, min = input.min || 6;
    var asked = input.asked || {};
    var attempts = (input.attempts || []).slice();
    if (session.length) attempts.push({ id: 'live', ts: Date.now() + 1, mode: 'adaptive', answers: session });
    var m = mastery(attempts), an = analyze(attempts);
    var askedCount = Object.keys(asked).length;
    if (askedCount >= max) return { stop: true, reason: 'أكملنا ' + max + ' أسئلة.' };

    var unclear = {}, confirmPre = {};
    session.forEach(function (a) {
      if (a.correct) return;
      if (a.err === 'undetermined' || a.confidence === 'low') unclear[a.concept] = (unclear[a.concept] || 0) + 1;
      if (a.prereqConfirmed) confirmPre[a.prereqConfirmed] = (confirmPre[a.prereqConfirmed] || 0) + 1;
    });

    var cands = [];
    Object.keys(unclear).forEach(function (c) {
      if (unclear[c] >= 2) return;      // two questions already went into typing this error
      cands.push({ concept: c, pri: 3, why: 'نوع الخطأ في «' + C[c].name + '» غير واضح بعد، فسؤال آخر يوضحه.' });
    });
    Object.keys(confirmPre).forEach(function (c) {
      cands.push({ concept: c, pri: 2.5, why: 'التشخيص أكد فجوة في «' + C[c].name + '»، ونريد قياسها بسؤال مباشر.' });
    });
    var path = buildPath(an);
    path.slice(0, 4).forEach(function (p, k) {
      cands.push({ concept: p.concept, pri: 2 - k * 0.1, why: '«' + C[p.concept].name + '» في مسارك الحالي' + (p.kind === 'repair' ? ' كإصلاح أساس' : '') + '.' });
    });
    if (!cands.length) {
      var untested = Object.keys(m).filter(function (id) { return m[id].status === 'untested'; });
      if (!untested.length) return { stop: true, reason: 'كل المفاهيم عندك متقنة أو مختبرة بما يكفي.' };
      var first = { concept: untested[0] };
      cands.push({ concept: first.concept, pri: 1, why: 'لم نختبر «' + C[first.concept].name + '» بعد، ونبدأ به.' });
    }

    var best = {};
    cands.forEach(function (c) { if (!best[c.concept] || best[c.concept].pri < c.pri) best[c.concept] = c; });
    var lastC = session.length ? session[session.length - 1].concept : null;
    var ranked = Object.keys(best).map(function (k) {
      var c = best[k], s = m[c.concept].score;
      c.score = s == null ? 0.5 : s;
      c.rank = c.pri + (1 - c.score) - (c.concept === lastC ? 0.8 : 0);   // spread across concepts
      return c;
    }).sort(function (a, b) { return b.rank - a.rank; });

    for (var i = 0; i < ranked.length; i++) {
      var cand = ranked[i];
      var q = chooseQuestion(cand.concept, cand.score, asked);
      if (q && !asked[q.id]) {
        return { qid: q.id, concept: cand.concept, reason: cand.why, level: q.level, stop: false };
      }
    }
    // last resort: cover any concept that still has an unasked question, weakest first
    var rest = Object.keys(C).sort(function (x, y) {
      return (m[x].score == null ? 0.5 : m[x].score) - (m[y].score == null ? 0.5 : m[y].score);
    });
    for (var j = 0; j < rest.length; j++) {
      var q2 = chooseQuestion(rest[j], m[rest[j]].score, asked);
      if (q2 && !asked[q2.id]) {
        return { qid: q2.id, concept: rest[j], reason: 'نغطي «' + C[rest[j]].name + '» لنكمل الصورة.', level: q2.level, stop: false };
      }
    }
    return { stop: true, reason: 'لا توجد أسئلة مناسبة متبقية.' };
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
    attempts.forEach(function (at) { at.answers.forEach(function (a) { var e = normErr(a.err); if (!a.correct && e) c[e] = (c[e] || 0) + 1; }); });
    return c;
  }
  /* evidence quality: how many mistakes rest on a named step or a diagnostic, vs a bare guess */
  function evidenceQuality(attempts) {
    var q = { total: 0, high: 0, medium: 0, low: 0, confirmed: 0, ruledOut: 0, undetermined: 0 };
    attempts.forEach(function (at) {
      at.answers.forEach(function (a) {
        if (a.correct) return;
        q.total++;
        var c = a.confidence || 'low';
        q[c] = (q[c] || 0) + 1;
        if (a.prereqConfirmed) q.confirmed++;
        if (a.prereqRuledOut) q.ruledOut++;
        if (normErr(a.err) === 'undetermined') q.undetermined++;
      });
    });
    return q;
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

  var BANDS = [{ id: 'primary', name: 'الابتدائي' }, { id: 'prep', name: 'الإعدادي' }, { id: 'secondary', name: 'الثانوي' }];
  var LEVELS = [{ n: 1, name: 'سهل' }, { n: 2, name: 'متوسط' }, { n: 3, name: 'متقدم' }, { n: 4, name: 'تحدٍّ' }];

  window.Engine = {
    data: D, concepts: C, questions: Qs, bands: BANDS, levels: LEVELS,
    classify: classify, matchStep: matchStep, diagnostic: diagnostic, resolve: resolve,
    nextAdaptive: nextAdaptive, targetLevel: targetLevel, chooseQuestion: chooseQuestion,
    mastery: mastery, analyze: analyze, buildPath: buildPath, pick: pick, shuffle: shuffle,
    prereqsDeep: prereqsDeep, dependents: dependents, depth: depth,
    sessionStats: sessionStats, errorCounts: errorCounts, improvement: improvement,
    evidenceQuality: evidenceQuality, overall: overall, normErr: normErr,
    MASTERED: MASTERED
  };
})();
