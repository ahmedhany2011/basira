/* Solver: a small offline maths engine for the assistant.
   No libraries, no network. Rational arithmetic (exact for school-sized numbers),
   a recursive-descent parser, and three jobs:
     - arithmetic with steps       2 + 3 * 4      → 14
     - simplify an expression     2(x + 3) - 4    → 2x + 2
     - solve a linear equation    3x + 5 = 20     → x = 5
   Anything outside that is refused plainly instead of guessed. */
(function () {
  /* ---------- rationals ---------- */
  function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { var t = a % b; a = b; b = t; } return a || 1; }
  function R(n, d) {
    if (d === 0) throw new Error('قسمة على صفر');
    if (d < 0) { n = -n; d = -d; }
    var g = gcd(n, d);
    if (!isFinite(n) || !isFinite(d) || Math.abs(n) > 1e12 || Math.abs(d) > 1e12) throw new Error('الأرقام كبيرة جدًا');
    return { n: n / g, d: d / g };
  }
  var rat = {
    add: function (a, b) { return R(a.n * b.d + b.n * a.d, a.d * b.d); },
    sub: function (a, b) { return R(a.n * b.d - b.n * a.d, a.d * b.d); },
    mul: function (a, b) { return R(a.n * b.n, a.d * b.d); },
    div: function (a, b) { return R(a.n * b.d, a.d * b.n); },
    neg: function (a) { return R(-a.n, a.d); },
    pow: function (a, k) {
      if (k < 0) return rat.div(R(1, 1), rat.pow(a, -k));
      var out = R(1, 1);
      for (var i = 0; i < k; i++) out = rat.mul(out, a);
      return out;
    },
    isZero: function (a) { return a.n === 0; },
    eq: function (a, b) { return a.n === b.n && a.d === b.d; }
  };
  function fmt(r) {
    if (r.d === 1) return String(r.n);
    return r.n + '/' + r.d;
  }
  function dec(r) {
    var v = r.n / r.d;
    return Math.round(v * 1000) / 1000;
  }

  /* ---------- tokens ---------- */
  var AR = '٠١٢٣٤٥٦٧٨٩';
  function normalize(s) {
    var out = '';
    s = String(s || '');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i], k = AR.indexOf(ch);
      if (k >= 0) out += String(k);
      else if (ch === '×' || ch === '·') out += '*';
      else if (ch === '÷') out += '/';
      else if (ch === '−' || ch === '–' || ch === '—') out += '-';
      else if (ch === '،' || ch === ',') out += ' ';
      else out += ch;
    }
    return out.replace(/\s+/g, ' ').trim();
  }
  /* ---------- Arabic phrasing ----------
     A student types "حل المعادلة 3س + 5 = 20" or "بسط المقدار 2س + 3س - 4".
     Keep the maths, drop the instruction words, and read a lone س as x. */
  var FILLER = ['حل','احل','أحل','حلّ','حلي','المعادلة','معادلة','المعادله','معادله','بسط','بسّط','ابسط','أبسط',
    'المقدار','مقدار','احسب','احسبلي','احسبها','أوجد','اوجد','اوجدلي','ناتج','كام','كم','قيمة','قيمه',
    'ما','هو','هي','هذا','هذه','التالي','التالية','الاتية','الآتية','لي','لو','سمحت','من','فضلك','ايه','إيه'];
  function mathify(s) {
    var t = normalize(s);
    t = t.replace(/يساوي|يساوى|تساوي|تساوى/g, '=');
    t = t.replace(/(^|[^\u0600-\u06FF])س(?=$|[^a-zA-Z\u0600-\u06FF])/g, '$1x');
    t = t.split(/\s+/).map(function (w) {
      if (!w) return '';
      var bare = w.replace(/[؟?،.,:;!]+$/, '');
      if (FILLER.indexOf(bare) >= 0) return '';
      if (bare.length > 1 && (bare[0] === 'و' || bare[0] === 'ف') && FILLER.indexOf(bare.slice(1)) >= 0) return '';
      return bare;
    }).filter(Boolean).join(' ');
    return t.trim();
  }

  function tokenize(s) {
    var t = [], i = 0;
    while (i < s.length) {
      var ch = s[i];
      if (ch === ' ') { i++; continue; }
      if (/[0-9]/.test(ch)) {
        var j = i; while (j < s.length && /[0-9]/.test(s[j])) j++;
        var num = s.slice(i, j);
        if (s[j] === '.') { var k = j + 1; while (k < s.length && /[0-9]/.test(s[k])) k++; num = s.slice(i, k); i = k; }
        else i = j;
        t.push({ t: 'num', v: num });
        continue;
      }
      if (/[a-zA-Z]/.test(ch)) {
        if (ch !== 'x' && ch !== 'X') throw new Error('أعرف المتغير x فقط');
        t.push({ t: 'var' }); i++; continue;
      }
      if ('+-*/^()='.indexOf(ch) >= 0) { t.push({ t: ch }); i++; continue; }
      throw new Error('رمز غير مفهوم: ' + ch);
    }
    return t;
  }

  /* ---------- parser ---------- */
  function parse(tokens) {
    var p = 0;
    function peek() { return tokens[p]; }
    function eat(type) { if (peek() && peek().t === type) { p++; return true; } return false; }
    function expr() {
      var node = term();
      while (peek() && (peek().t === '+' || peek().t === '-')) {
        var op = tokens[p++].t;
        node = { k: 'op', op: op, a: node, b: term() };
      }
      return node;
    }
    function startsFactor(tk) { return !!tk && (tk.t === 'num' || tk.t === 'var' || tk.t === '('); }
    function term() {
      var node = unary();
      for (;;) {
        var tk = peek();
        if (tk && (tk.t === '*' || tk.t === '/')) {
          var op = tokens[p++].t;
          node = { k: 'op', op: op, a: node, b: unary() };
        } else if (startsFactor(tk)) {
          node = { k: 'op', op: '*', a: node, b: unary() };
        } else break;
      }
      return node;
    }
    function unary() {
      if (peek() && peek().t === '-') { p++; return { k: 'neg', a: unary() }; }
      if (peek() && peek().t === '+') { p++; return unary(); }
      return power();
    }
    function power() {
      var base = primary();
      if (peek() && peek().t === '^') { p++; return { k: 'op', op: '^', a: base, b: unary() }; }
      return base;
    }
    function primary() {
      var tk = peek();
      if (!tk) throw new Error('التعبير ناقص');
      if (tk.t === 'num') { p++; return { k: 'num', v: tk.v }; }
      if (tk.t === 'var') { p++; return { k: 'var' }; }
      if (tk.t === '(') {
        p++;
        var inner = expr();
        if (!eat(')')) throw new Error('قوس غير مغلق');
        return inner;
      }
      throw new Error('جزء غير مفهوم في التعبير');
    }
    var ast = expr();
    if (p < tokens.length) throw new Error('جزء زائد في التعبير');
    return ast;
  }

  function hasVar(node) {
    if (!node) return false;
    if (node.k === 'var') return true;
    if (node.k === 'num') return false;
    if (node.k === 'neg') return hasVar(node.a);
    return hasVar(node.a) || hasVar(node.b);
  }

  /* ---------- numeric evaluation with steps ---------- */
  function evalNum(node, steps) {
    if (node.k === 'num') {
      var v = node.v.indexOf('.') >= 0
        ? (function () { var parts = node.v.split('.'); return R(parseInt(parts.join(''), 10), Math.pow(10, parts[1].length)); })()
        : R(parseInt(node.v, 10), 1);
      return v;
    }
    if (node.k === 'neg') return rat.neg(evalNum(node.a, steps));
    if (node.k === 'op') {
      var a = evalNum(node.a, steps), b = evalNum(node.b, steps);
      var r;
      if (node.op === '+') r = rat.add(a, b);
      else if (node.op === '-') r = rat.sub(a, b);
      else if (node.op === '*') r = rat.mul(a, b);
      else if (node.op === '/') r = rat.div(a, b);
      else if (node.op === '^') {
        if (b.d !== 1 || b.n < 0) throw new Error('الأس لازم يكون عددًا صحيحًا غير سالب');
        r = rat.pow(a, b.n);
      }
      var isPlainFrac = node.op === '/' && node.a.k === 'num' && node.b.k === 'num' &&
        node.a.v.indexOf('.') < 0 && node.b.v.indexOf('.') < 0;
      if (steps && !isPlainFrac) {
        var sym = { '+': '+', '-': '−', '*': '×', '/': '÷', '^': '^' }[node.op];
        var line = fmt(a) + ' ' + sym + ' ' + fmt(b) + ' = ' + fmt(r);
        if (node.op === '+' || node.op === '-') {
          if (a.d !== b.d) line = 'نوحّد المقامات: ' + fmt(a) + ' و' + fmt(b) + ' ← ' + line;
        }
        steps.push(line);
      }
      return r;
    }
    throw new Error('تعبير به متغير لا يمكن حسابه رقميًا');
  }

  /* ---------- polynomials in x ---------- */
  function P(map) { return map; }
  function pZero() { return {}; }
  function pConst(r) { return rat.isZero(r) ? {} : { 0: r }; }
  function pVar() { return { 1: R(1, 1) }; }
  function pGet(p, d) { return p[d] || R(0, 1); }
  function pAdd(a, b, sign) {
    var out = {}, k;
    for (k in a) out[k] = a[k];
    for (k in b) out[k] = sign > 0 ? rat.add(pGet(out, k), b[k]) : rat.sub(pGet(out, k), b[k]);
    for (k in out) if (rat.isZero(out[k])) delete out[k];
    return out;
  }
  function pMul(a, b) {
    var out = {};
    for (var i in a) for (var j in b) {
      var d = (+i) + (+j);
      out[d] = rat.add(pGet(out, d), rat.mul(a[i], b[j]));
    }
    for (var k in out) if (rat.isZero(out[k])) delete out[k];
    return out;
  }
  function pScale(a, r) { var out = {}; for (var k in a) { var v = rat.mul(a[k], r); if (!rat.isZero(v)) out[k] = v; } return out; }
  function toPoly(node) {
    if (node.k === 'num') {
      var v = node.v.indexOf('.') >= 0
        ? (function () { var parts = node.v.split('.'); return R(parseInt(parts.join(''), 10), Math.pow(10, parts[1].length)); })()
        : R(parseInt(node.v, 10), 1);
      return pConst(v);
    }
    if (node.k === 'var') return pVar();
    if (node.k === 'neg') return pScale(toPoly(node.a), R(-1, 1));
    if (node.k === 'op') {
      var a = toPoly(node.a), b = toPoly(node.b);
      if (node.op === '+') return pAdd(a, b, 1);
      if (node.op === '-') return pAdd(a, b, -1);
      if (node.op === '*') return pMul(a, b);
      if (node.op === '/') {
        if (Object.keys(b).length !== 1 || !b[0]) throw new Error('القسمة على تعبير به x غير مدعومة');
        return pScale(a, rat.div(R(1, 1), b[0]));
      }
      if (node.op === '^') {
        if (Object.keys(b).length !== 1 || !b[0] || b[0].d !== 1 || b[0].n < 0 || b[0].n > 4) throw new Error('الأس في التعبير لازم يكون عددًا صحيحًا من 0 إلى 4');
        var out = pConst(R(1, 1));
        for (var i = 0; i < b[0].n; i++) out = pMul(out, a);
        return out;
      }
    }
    throw new Error('تعبير غير مدعوم');
  }
  function fmtPoly(p) {
    var degs = Object.keys(p).map(Number).sort(function (a, b) { return b - a; });
    if (!degs.length) return '0';
    var out = '';
    degs.forEach(function (d, i) {
      var coef = p[d];
      var sign = coef.n < 0 ? '−' : (i ? '+' : '');
      var abs = R(Math.abs(coef.n), coef.d);
      var coefTxt = (abs.n === 1 && abs.d === 1 && d > 0) ? '' : (abs.d !== 1 && d > 0 ? '(' + fmt(abs) + ')' : fmt(abs));
      var varTxt = d === 0 ? '' : (d === 1 ? 'x' : 'x^' + d);
      var body = coefTxt + varTxt;
      out += (i === 0 ? (coef.n < 0 ? '−' : '') : ' ' + sign + ' ') + body;
    });
    return out;
  }

  /* ---------- the three jobs ---------- */
  function solveArithmetic(text) {
    var ast = parse(tokenize(text));
    var steps = [];
    var value = evalNum(ast, steps);
    var lines = steps.length > 1 ? steps : steps;
    return {
      ok: true, kind: 'arith',
      steps: lines,
      answer: fmt(value) + (value.d !== 1 ? ' ≈ ' + dec(value) : '')
    };
  }

  function solveSimplify(text) {
    var ast = parse(tokenize(text));
    var poly = toPoly(ast);
    var steps = [];
    steps.push('نفكّ الأقواس ونضرب الحدود: ' + fmtPoly(poly));
    var combined = fmtPoly(poly);
    if (Object.keys(poly).length > 1) steps.push('نجمع الحدود المتشابهة: ' + combined);
    return { ok: true, kind: 'simplify', steps: steps, answer: combined };
  }

  function solveLinear(text) {
    var sides = text.split('=');
    if (sides.length !== 2) throw new Error('المعادلة لازم يكون فيها = واحدة');
    var L = toPoly(parse(tokenize(sides[0])));
    var Rr = toPoly(parse(tokenize(sides[1])));
    var diff = pAdd(L, Rr, -1);                    // L - R = 0
    var a = pGet(diff, 1), b = pGet(diff, 0);
    var steps = [];
    steps.push('نجمع حدود x في طرف والأرقام في الطرف الآخر: ' + fmtPoly(diff) + ' = 0');
    if (rat.isZero(a)) {
      if (rat.isZero(b)) return { ok: true, kind: 'linear', steps: steps, answer: 'صحيحة لأي قيمة لـ x' };
      return { ok: true, kind: 'linear', steps: steps, answer: 'لا يوجد حل' };
    }
    if (!rat.isZero(b)) {
      var coefTxt = (a.n === 1 && a.d === 1) ? '' : (a.d === 1 ? fmt(a) : '(' + fmt(a) + ')');
      steps.push('ننقل الحد المطلق: ' + coefTxt + 'x = ' + fmt(rat.neg(b)));
    }
    var x = rat.div(rat.neg(b), a);
    steps.push('نقسم على معامل x: x = ' + fmt(x));
    return { ok: true, kind: 'linear', steps: steps, answer: 'x = ' + fmt(x) };
  }

  function looksMathy(text) {
    var t = mathify(text);
    if (!/[0-9]/.test(t)) return false;
    if (!/[+\-*/^=()]/.test(t)) return false;
    if (/[\u0600-\u06FF]/.test(t)) return false;          // an Arabic sentence, not an expression
    return true;
  }

  function solve(text) {
    var t = mathify(text);
    if (!t) return { ok: false, error: 'لم أكتب شيئًا' };
    try {
      if (t.indexOf('=') >= 0) {
        var sides = t.split('=');
        var withVar = sides.some(function (s) { return hasVar(parse(tokenize(s))); });
        if (withVar) return solveLinear(t);
        // arithmetic equality check: 2 + 3 = 5
        var l = evalNum(parse(tokenize(sides[0])), null);
        var r = evalNum(parse(tokenize(sides[1])), null);
        return {
          ok: true, kind: 'check',
          steps: [fmt(l) + (rat.eq(l, r) ? ' = ' : ' ≠ ') + fmt(r)],
          answer: rat.eq(l, r) ? 'المتساوية صحيحة' : 'المتساوية غير صحيحة'
        };
      }
      var ast = parse(tokenize(t));
      if (hasVar(ast)) return solveSimplify(t);
      return solveArithmetic(t);
    } catch (e) {
      return { ok: false, error: e.message || 'لم أستطع حل هذا التعبير' };
    }
  }

  /* Compare a typed answer with a question's correct answer (numbers or simple fractions). */
  function checkAnswer(typed, correct) {
    /* the site writes fractions as [a|b] and powers as ^{n}; make them plain maths */
    function plain(s) {
      return String(s)
        .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '($1)/($2)')
        .replace(/\^\{([^}]+)\}/g, '^($1)');
    }
    function val(s) {
      var t = mathify(plain(s));
      if (!/^[0-9xX+\-*/^().\s]+$/.test(t)) return null;
      try { return evalNum(parse(tokenize(t)), null); } catch (e) { return null; }
    }
    var a = val(typed), b = val(correct);
    if (!a || !b) return null;
    return rat.eq(a, b);
  }

  window.Solver = { solve: solve, looksMathy: looksMathy, checkAnswer: checkAnswer, normalize: normalize, mathify: mathify, fmt: fmt };
})();
