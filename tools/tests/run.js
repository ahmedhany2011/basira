#!/usr/bin/env node
/* BASIRA test suite: classifier, diagnostic follow-ups, mastery scoring,
   concept ordering, learning path regeneration, adaptive selection and the assistant.
   Run:  node tools/tests/run.js
   No dependencies: it loads the same data and engine files the site loads. */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const mem = {};
global.localStorage = {
  getItem: function (k) { return k in mem ? mem[k] : null; },
  setItem: function (k, v) { mem[k] = String(v); },
  removeItem: function (k) { delete mem[k]; }
};
global.window = {};
function load(rel) { eval(fs.readFileSync(path.join(root, rel), 'utf8')); }
load('data/data.js');
load('js/engine.js');
load('js/store.js');
if (fs.existsSync(path.join(root, 'js/solver.js'))) load('js/solver.js');
if (fs.existsSync(path.join(root, 'js/assistant.js'))) load('js/assistant.js');

const E = window.window ? window.window.Engine : window.Engine;
const Store = window.Store;
const A = window.Assistant;

let pass = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  failures.push(name + (detail === undefined ? '' : '  → ' + JSON.stringify(detail)));
}
function eq(name, actual, expected) { ok(name, actual === expected, { actual: actual, expected: expected }); }
function group(title) { console.log('\n' + title); }
function attempt(answers, ts) { return { id: 'x' + (ts || 1), ts: ts || Date.now(), mode: 'adaptive', answers: answers }; }
function ans(qid, concept, correct, extra) {
  return Object.assign({ qid: qid, concept: concept, correct: correct, err: correct ? null : 'law', confidence: 'high' }, extra || {});
}

/* ---------------------------------------------------------------- data */
group('1. data integrity');
ok('at least 100 questions', E.data.questions.length >= 100, E.data.questions.length);
ok('17 concepts', E.data.concepts.length === 17, E.data.concepts.length);
const BANDS = ['primary', 'prep', 'secondary'];
ok('every concept has a known band', E.data.concepts.every(c => BANDS.indexOf(c.band) >= 0));
ok('every question has a known band', E.data.questions.every(q => BANDS.indexOf(q.band) >= 0));
ok('every question level is 1..4', E.data.questions.every(q => q.level >= 1 && q.level <= 4));
ok('every concept has at least 3 questions', E.data.concepts.every(c => E.data.questions.filter(q => q.concept === c.id).length >= 3));
ok('every concept has 2 difficulty levels', E.data.concepts.every(c =>
  new Set(E.data.questions.filter(q => q.concept === c.id).map(q => q.level)).size >= 2));
ok('every band has questions', BANDS.every(b => E.data.questions.some(q => q.band === b)));
ok('every concept is reachable in some band', E.data.concepts.every(c => E.data.questions.some(q => q.concept === c.id)));
ok('no cycles in prerequisites', (function () {
  const seen = {}, stack = {};
  function visit(id) { if (stack[id]) return false; if (seen[id]) return true; stack[id] = 1;
    for (const p of E.concepts[id].prereqs) if (!visit(p)) return false;
    delete stack[id]; seen[id] = 1; return true; }
  return E.data.concepts.every(c => visit(c.id));
})());
ok('every concept appears in the path graph', E.data.concepts.every(c => E.depth(c.id) >= 0));
const KINDS = ['concept', 'law', 'arith', 'order', 'sign'];
ok('every question has steps', E.data.questions.every(q => q.steps && q.steps.length >= 1));
ok('every step has a known kind', E.data.questions.every(q => q.steps.every(s => KINDS.indexOf(s.kind) >= 0)));
ok('every question has at least one non-concept step', E.data.questions.every(q => q.steps.some(s => s.kind !== 'concept')));
ok('mcq: exactly one correct option', E.data.questions.filter(q => q.type === 'mcq').every(q =>
  q.options.length === q.errors.length && q.errors.filter(e => e === null).length === 1 && q.errors[q.answer] === null));
/* level practice: the picker mode returns questions of the requested band and difficulty */
(function () {
  const b = E.pick('level', [], { band: 'primary', level: 1, count: 8 });
  ok('level practice returns 8 questions', b.length === 8, b.length);
  ok('level practice respects the band', b.every(q => q.band === 'primary'), b.map(q => q.band));
  ok('level practice respects the difficulty', b.every(q => q.level === 1), b.map(q => q.level));
  const p3 = E.pick('level', [], { band: 'prep', level: 3, count: 8 });
  ok('a harder level returns that level', p3.length === 8 && p3.every(q => q.band === 'prep'), p3.map(q => q.band + q.level));
  ok('an empty band widens instead of returning nothing', E.pick('level', [], { band: 'secondary', level: 1, count: 8 }).length === 8);
  const pl = E.pick('placement', []);
  ok('placement covers every concept once', pl.length === E.data.concepts.length, pl.length);
  ok('placement has no duplicate concept', new Set(pl.map(q => q.concept)).size === pl.length);
})();

eq('error codes', Object.keys(E.data.errorTypes).sort().join(','),
  'arith,concept,law,order,prereq,sign,undetermined');
ok('prerequisites exist', E.data.concepts.every(c => c.prereqs.every(p => !!E.concepts[p])));

/* --------------------------------------------------------- classifier */
group('2. classifier: step + final answer');
const q10 = E.questions.q10;          // 1/2 + 1/3, options: 2/5 (law), 1/6 (arith), 5/6 (right), 2/6 (law)
eq('correct answer', E.classify(q10, 2).correct, true);
let r = E.classify(q10, 0, { index: 1, source: 'list' });   // step 1 = unify denominators (law)
eq('step agrees with answer → type', r.err, 'law');
eq('step agrees with answer → confidence', r.confidence, 'high');
eq('step agrees with answer → basis', r.basis, 'step');
r = E.classify(q10, 0, { index: 3, source: 'list' });       // step 3 = addition (arith)
eq('step disagrees with answer → type stays the step', r.err, 'arith');
eq('step disagrees with answer → medium', r.confidence, 'medium');
r = E.classify(q10, 0, { index: null, source: 'none' });    // no step, modelled distractor
eq('no step, modelled distractor → medium', r.confidence, 'medium');
eq('no step, modelled distractor → type', r.err, 'law');
r = E.classify(q10, null, { index: null, source: 'none' });
eq('no evidence at all → undetermined', r.err, 'undetermined');
eq('no evidence at all → low', r.confidence, 'low');
const q09 = E.questions.q09;                                 // typed question, traps carry codes
r = E.classify(q09, '999999', { index: null, source: 'none' });
eq('typed garbage → undetermined', r.err, 'undetermined');
eq('typed sign flip → sign', E.classify(q09, '-18', { index: null, source: 'none' }).err, 'sign');
eq('matchStep by number', E.matchStep(q10, 'الخطوة 3'), 2);
eq('matchStep by arabic-indic number', E.matchStep(q10, '٢'), 1);
eq('matchStep by step text', E.matchStep(q10, '[1|2] = [3|6]'), 1);
eq('matchStep unknown text', E.matchStep(q10, 'مش عارف'), null);
const q04 = E.questions.q04;                                 // 8 + 4 × 3
r = E.classify(q04, 0, { index: 1, source: 'list' });        // step 1 = multiplication (arith), answer 36 = order
eq('arith step but answer models order → step wins', r.err, 'arith');
eq('legacy step code maps to sign', E.normErr('step'), 'sign');

/* ------------------------------------------------------------ mastery */
group('3. mastery scoring');
let m = E.mastery([attempt([ans('q01', 'arith', true), ans('q02', 'arith', true)])]);
eq('two correct → mastered', m.arith.status, 'mastered');
ok('two correct → score above threshold', m.arith.score > 0.7, m.arith.score);
m = E.mastery([attempt([ans('q01', 'arith', true)])]);
eq('one correct → probe', m.arith.status, 'probe');
const up = E.mastery([attempt([ans('q01', 'arith', false), ans('q02', 'arith', true)], 2000)]).arith.score;
const down = E.mastery([attempt([ans('q01', 'arith', true), ans('q02', 'arith', false)], 2000)]).arith.score;
ok('recent answers weigh more (decay)', up > down, { up: up, down: down });
m = E.mastery([attempt([ans('q01', 'arith', false, { err: 'sign' }), ans('q02', 'arith', false, { err: 'sign' })])]);
eq('error types are counted', m.arith.errors.sign, 2);
m = E.mastery([attempt([ans('q10', 'frac', false, { err: 'prereq', prereqConfirmed: 'arith' })])]);
eq('confirmed prerequisite recorded on the concept', m.frac.prereqGaps.arith, 1);
eq('confirmed prerequisite marked on the prerequisite itself', m.arith.confirmedWeak, 1);

/* ---------------------------------------------------------- ordering */
group('4. concept ordering');
eq('depth of a root concept', E.depth('arith'), 0);
eq('depth one step up', E.depth('order'), 1);
eq('depth of the deepest concept', E.depth('lineq'), 4);
const deep = E.prereqsDeep('lineq');
ok('prereqsDeep reaches every ancestor', ['frac', 'alg', 'arith', 'order', 'pow', 'powlaws'].every(p => deep.indexOf(p) >= 0), deep);
ok('dependents of arith', ['order', 'frac', 'pow'].every(d => E.dependents('arith').indexOf(d) >= 0));

/* ------------------------------------------------ path regeneration */
group('5. learning path');
const weak = [attempt([
  ans('q01', 'arith', false, { err: 'sign' }),
  ans('q02', 'arith', false, { err: 'arith' }),
  ans('q10', 'frac', false, { err: 'prereq', prereqConfirmed: 'arith' }),
  ans('q11', 'frac', false, { err: 'law' })
])];
let an = E.analyze(weak);
let p = E.buildPath(an);
ok('path starts with the prerequisite', p[0].concept === 'arith', p.map(x => x.concept));
eq('confirmed prerequisite becomes a repair step', p[0].kind, 'repair');
ok('path is ordered by depth', p.every((x, i) => i === 0 || E.depth(p[i - 1].concept) <= E.depth(x.concept)));
// after the prerequisite is mastered the repair step disappears
const fixed = [attempt([
  ans('q01', 'arith', true), ans('q02', 'arith', true), ans('q03', 'arith', true),
  ans('q10', 'frac', false, { err: 'law' }), ans('q11', 'frac', false, { err: 'law' })
])];
const an2 = E.analyze(fixed), p2 = E.buildPath(an2);
ok('mastered prerequisite leaves the path', p2.every(x => x.concept !== 'arith'), p2.map(x => x.concept));
ok('regenerated path has no repair steps', p2.every(x => x.kind !== 'repair'));
const und = E.analyze([attempt([ans('q10', 'frac', false, { err: 'undetermined', confidence: 'low' })])]);
ok('undetermined errors are reported in the path text', /لم نحدد نوعه|غير محدد/.test(E.buildPath(und)[0].why) ||
  und.gaps.some(g => g.undetermined > 0));

/* -------------------------------------------------------- diagnostics */
group('6. diagnostic follow-ups');
const wrongNoStep = E.classify(q10, 0, { index: null, source: 'none' });
let d = E.diagnostic(q10, wrongNoStep, E.mastery([]), []);
eq('closest unmastered prerequisite is tested', d.concept, 'arith');
ok('diagnostic question belongs to that prerequisite', d.question && d.question.concept === 'arith');
eq('diagnostic question is multiple choice', d.question.type, 'mcq');
const mastered = E.mastery([attempt([ans('q01', 'arith', true), ans('q02', 'arith', true), ans('q03', 'arith', true)])]);
d = E.diagnostic(q10, wrongNoStep, mastered, []);
eq('a mastered prerequisite is ruled out without a question', d.skipped, 'prereq-mastered');
const sess = { asked: {}, results: { arith: false } };
d = E.diagnostic(q10, wrongNoStep, E.mastery([]), [], sess);
ok('a diagnostic already answered this session is reused', d.reuse === true && d.correct === false, d);
let v = E.resolve(wrongNoStep, { concept: 'arith', question: { id: 'q01', answer: 1 } }, false);
eq('failed diagnostic → prerequisite gap', v.err, 'prereq');
eq('failed diagnostic → high confidence', v.confidence, 'high');
eq('failed diagnostic keeps the direct error', v.also, 'law');
v = E.resolve(wrongNoStep, { concept: 'arith', question: { id: 'q01', answer: 1 } }, true);
eq('passed diagnostic → ruled out', v.prereqRuledOut, 'arith');
eq('passed diagnostic → the type stands', v.err, 'law');

/* ----------------------------------------------------------- adaptive */
group('7. adaptive assessment');
let session = [], asked = {};
const seenConcepts = {};
for (let i = 0; i < 12; i++) {
  const nx = E.nextAdaptive({ attempts: [], session: session, asked: asked, max: 10, min: 6 });
  if (nx.stop) break;
  ok('adaptive never repeats a question', !asked[nx.qid], nx.qid);
  asked[nx.qid] = 1;
  seenConcepts[nx.concept] = 1;
  const q = E.questions[nx.qid];
  const correct = q.concept !== 'frac';
  session.push({ qid: q.id, concept: q.concept, correct: correct, err: correct ? null : 'undetermined', confidence: correct ? 'high' : 'low' });
}
eq('adaptive stops at the question cap', Object.keys(asked).length, 10);
ok('adaptive spreads over several concepts', Object.keys(seenConcepts).length >= 3, Object.keys(seenConcepts));
const unclear = E.nextAdaptive({ attempts: [], session: [{ qid: 'q10', concept: 'frac', correct: false, err: 'undetermined', confidence: 'low' }], asked: { q10: 1 }, max: 10, min: 6 });
eq('an unclear error is chased first', unclear.concept, 'frac');
eq('target level for a weak concept', E.targetLevel(0.2), 1);
eq('target level for a strong concept', E.targetLevel(0.9), 4);
const allGood = [];
E.data.concepts.forEach(c => E.data.questions.filter(q => q.concept === c.id).slice(0, 2).forEach(q => allGood.push({ qid: q.id, concept: c.id, correct: true })));
ok('nothing left to ask when everything is mastered', E.nextAdaptive({ attempts: [attempt(allGood)], session: [], asked: {}, max: 10, min: 6 }).stop === true);

/* -------------------------------------------------------------- store */
group('8. store: legacy data and demo seed');
mem['basira.users'] = JSON.stringify({ 'a@b.co': { name: 'طالب', email: 'a@b.co', pass: 'x', grade: '1', focus: 'lineq' } });
mem['basira.session'] = JSON.stringify('a@b.co');
mem['basira.attempts.a@b.co'] = JSON.stringify([{ id: 'old', ts: 1, mode: 'placement', answers: [{ qid: 'q01', concept: 'arith', correct: false, given: '10', err: 'step' }] }]);
const migrated = Store.attempts();
eq('legacy step code migrated to sign', migrated[0].answers[0].err, 'sign');
eq('legacy answer gains a confidence field', migrated[0].answers[0].confidence, 'low');
Store.seedDemo();
const demo = Store.attempts();
ok('demo seed writes three sessions', demo.length === 3, demo.length);
const demoAns = demo.reduce((a, x) => a.concat(x.answers), []);
const demoWrong = demoAns.filter(a => !a.correct);
ok('every demo wrong answer carries a type', demoWrong.every(a => !!a.err), demoWrong.filter(a => !a.err).length);
ok('most demo wrong answers name a step', demoWrong.filter(a => a.step).length / demoWrong.length > 0.4);
ok('demo answers carry confidence', demoAns.every(a => a.confidence));
ok('demo includes a confirmed prerequisite gap', demoAns.some(a => a.prereqConfirmed));

/* ---------------------------------------------------------- assistant */
if (A) {
  group('9. learning assistant');
  const ctx = { concept: 'frac', question: q10, error: 'law', step: { index: 1, kind: 'law' } };
  const why = A.reply('لماذا أخطأت؟', ctx);
  ok('assistant explains the error type from the content', why.text.indexOf(E.data.errorTypes.law.name) >= 0, why.text.slice(0, 80));
  const concept = A.reply('اشرح المفهوم', ctx);
  ok('assistant returns the seeded tip', concept.text.indexOf(E.concepts.frac.tip.replace(/`/g, '').slice(0, 25)) >= 0, concept.text.slice(0, 80));
  const hint = A.reply('تلميح', ctx);
  ok('assistant returns the question hint', hint.text.indexOf(q10.hint.replace(/`/g, '').slice(0, 12)) >= 0);
  const example = A.reply('مثال', ctx);
  ok('assistant returns the seeded example', example.text.indexOf(E.concepts.frac.example.slice(0, 8)) >= 0);
  const pre = A.reply('ما الأساس الذي أحتاجه؟', ctx);
  ok('assistant names the prerequisite from the content', pre.text.indexOf(E.concepts.arith.name) >= 0);
  ok('every error type carries a fix line', Object.keys(E.data.errorTypes).every(k => !!E.data.errorTypes[k].fix));
  ok('assistant includes the fix for the error type', why.text.indexOf(E.data.errorTypes.law.fix) >= 0, why.text.slice(0, 120));
  eq('typed question routed to the error intent', A.reply('ليه غلطت في السؤال ده؟', ctx).intent, 'error');
  eq('typed question routed to the concept intent', A.reply('أنا مش فاهم الفكرة', ctx).kind, 'answer');
  const noCtx = A.reply('اشرح المفهوم', {});
  eq('no concept in context → honest fallback', noCtx.kind, 'fallback');
  const unknown = A.reply('ما هو الطقس اليوم؟', ctx);
  eq('assistant refuses what is outside the seeded content', unknown.kind, 'fallback');
  ok('assistant never invents an answer', /لا أجد|لا أعرف|خارج/.test(unknown.text), unknown.text);
}

/* --------------------------------------------- assistant chat (free-form) */
group('10. assistant chat: free-form questions and follow-ups');
const chatCtx = {
  attempts: [attempt([
    ans('q10', 'frac', false, { err: 'law' }),
    ans('q11', 'frac', false, { err: 'law' }),
    ans('q02', 'arith', false, { err: 'sign' })
  ], 2)]
};
eq('concept from a free sentence', A.conceptFrom('اشرحلي الإشارات'), 'arith');
eq('longest alias wins', A.conceptFrom('قوانين الأسس صعبة'), 'powlaws');
eq('no concept in an off-topic sentence', A.conceptFrom('مين فاز في الماتش'), null);
let cr = A.reply('ليه غلطت في الكسور؟', chatCtx);
eq('why-question routed to error intent', cr.intent, 'error');
ok('why-question names the concept', cr.text.indexOf(E.concepts.frac.name) >= 0, cr.text.slice(0, 80));
ok('why-question counts the real mistakes', cr.text.indexOf('2') >= 0 && cr.text.indexOf('خطأ') >= 0, cr.text.slice(0, 120));
cr = A.reply('اشرحلي الإشارات', chatCtx);
ok('explain returns the seeded tip', cr.text.indexOf(E.concepts.arith.tip.slice(0, 20)) >= 0, cr.text.slice(0, 80));
cr = A.reply('إيه اللي أراجعه الأول؟', chatCtx);
ok('review-first answers from the path', cr.text.indexOf('أول ما تراجعه') >= 0 || cr.text.indexOf('لا توجد فجوة') >= 0, cr.text.slice(0, 80));
cr = A.reply('امتى أبدأ المعادلات؟', chatCtx);
eq('when-question routed to the when intent', cr.intent, 'when');
ok('when-question names the prerequisites', cr.text.indexOf('يعتمد على') >= 0, cr.text.slice(0, 90));
cr = A.reply('ومثال؟', { lastConcept: 'frac' });
ok('a follow-up keeps the previous concept', cr.text.indexOf(E.concepts.frac.name) >= 0, cr.text.slice(0, 80));
cr = A.reply('مستواي فين؟', chatCtx);
ok('progress answer comes from mastery', /مفهوم|نتائج/.test(cr.text), cr.text.slice(0, 80));
cr = A.reply('مين فاز في الماتش', chatCtx);
eq('off-topic is a fallback', cr.kind, 'fallback');
ok('off-topic points at what it does cover', /أقدر أجاوب/.test(cr.text), cr.text.slice(0, 60));

/* --------------------------------------------------------------- session */
group('11. session persistence');
Store.register({ name: 'طالب', email: 's@test.local', password: 'secret1' });
ok('signed in after register', !!Store.current());
ok('remembered address survives', Store.remembered() === 's@test.local');
const sessEmail = JSON.parse(mem['basira.session'] || 'null');
eq('session stored in localStorage', sessEmail, 's@test.local');
Store.logout();
eq('logout clears the session', Store.current(), null);
eq('logout forgets the remembered address', Store.remembered(), null);
eq('logout keeps the account itself', typeof JSON.parse(mem['basira.users'])['s@test.local'], 'object');
eq('signing in again works', Store.login('s@test.local', 'secret1').ok, true);
ok('session restored after login', !!Store.current());

/* --------------------------------------------------------- offline solver */
group('12. offline solver');
const SV = window.Solver;
ok('solver loaded', !!SV);
eq('arithmetic respects order', SV.solve('2 + 3 * 4').answer, '14');
ok('fractions stay exact', SV.solve('1/2 + 1/3').answer.indexOf('5/6') >= 0, SV.solve('1/2 + 1/3').answer);
ok('fraction steps mention the common denominator', SV.solve('1/2 + 1/3').steps.join(' ').indexOf('نوحّد') >= 0);
eq('linear equation', SV.solve('3x + 5 = 20').answer, 'x = 5');
eq('linear with x on both sides', SV.solve('2x - 3 = x + 4').answer, 'x = 7');
eq('implicit multiplication', SV.solve('3(x - 1) = 2x + 5').answer, 'x = 8');
eq('simplify with brackets', SV.solve('2(x + 3) - 4').answer, '2x + 2');
eq('simplify like terms', SV.solve('x^2 + x^2 + 3x - x').answer, '2x^2 + 2x');
eq('division by zero refused', SV.solve('5/0').ok, false);
eq('unknown variable refused', SV.solve('2x + 3y').ok, false);
eq('half-finished expression refused', SV.solve('5 +').ok, false);
eq('numeric answer check', SV.checkAnswer('10/12', '5/6'), true);
eq('wrong numeric answer check', SV.checkAnswer('7/12', '5/6'), false);
ok('assistant solves typed maths', A.reply('3x + 5 = 20', {}).text.indexOf('x = 5') >= 0);
ok('assistant shows the steps', A.reply('2 + 3 * 4', {}).text.indexOf('الخطوات') >= 0);
eq('assistant refuses what it cannot solve', A.reply('2x + 3y', {}).kind, 'fallback');
eq('assistant checks an answer against the question',
  A.reply('7/12', { question: q10 }).intent, 'check');
eq('Arabic-phrased linear equation', SV.solve('حل المعادلة 3س + 5 = 20').answer, 'x = 5');
ok('Arabic-phrased simplify', SV.solve('بسط المقدار 2س + 3س - 4').answer.indexOf('5x') === 0);
eq('Arabic "يساوي" reads as equals', SV.solve('3س + 5 يساوي 20').answer, 'x = 5');
ok('Arabic-Indic digits', SV.solve('٢/٣ + ١/٦').answer.indexOf('5/6') >= 0);
eq('an Arabic question is not treated as maths', SV.looksMathy('اشرحلي الكسور'), false);
eq('assistant solves Arabic-phrased maths', A.reply('حل المعادلة 3س + 5 = 20', {}).intent, 'solve');
eq('assistant solves Arabic-phrased simplify', A.reply('بسط المقدار 2س + 3س - 4', {}).intent, 'solve');

/* -------------------------------------------------------------- report */
console.log('\n' + (failures.length ? 'FAILURES:' : 'all tests passed'));
failures.forEach(f => console.log(' ✗ ' + f));
console.log('\n' + pass + ' passed, ' + failures.length + ' failed');
process.exit(failures.length ? 1 : 0);
