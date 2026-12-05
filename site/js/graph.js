/* Interactive SVG concept graph. Layers = prerequisite depth; arrows point prerequisite -> concept. */
(function () {
  var NS = 'http://www.w3.org/2000/svg';
  function el(name, attrs, parent) {
    var n = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n); return n;
  }
  function render(host, an, onSelect, selected) {
    var E = window.Engine, C = E.concepts, m = an.mastery;
    var W = 900, NW = 170, NH = 58, GAPY = 118, PADY = 40;
    var ids = Object.keys(C), layers = {};
    ids.forEach(function (id) { var d = E.depth(id); (layers[d] = layers[d] || []).push(id); });
    var maxD = Math.max.apply(null, Object.keys(layers).map(Number));
    var H = PADY * 2 + NH + maxD * GAPY;
    var pos = {};
    Object.keys(layers).forEach(function (d) {
      var row = layers[d], step = W / (row.length + 1);
      row.forEach(function (id, i) { pos[id] = { x: step * (i + 1), y: PADY + NH / 2 + d * GAPY }; });
    });
    host.innerHTML = '';
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'group', 'aria-label': 'خريطة المفاهيم الرياضية وعلاقاتها' }, host);
    var defs = el('defs', {}, svg);
    [['ar', '#475a85'], ['ar-hot', '#f59e0b'], ['ar-conf', '#e879f9']].forEach(function (a) {
      var mk = el('marker', { id: a[0], viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
      el('path', { d: 'M0 0L10 5L0 10z', fill: a[1] }, mk);
    });
    var gE = el('g', {}, svg), gN = el('g', {}, svg), edges = [], nodes = {};

    // an edge is "confirmed" when a diagnostic question tied this concept's trouble to that prerequisite
    var confirmedEdge = {};
    (an.gaps || []).forEach(function (gap) {
      (gap.confirmed || []).forEach(function (p) { confirmedEdge[p + '>' + gap.concept] = 1; });
    });

    ids.forEach(function (id) {
      C[id].prereqs.forEach(function (p) {
        var a = pos[p], b = pos[id];
        var x1 = a.x, y1 = a.y + NH / 2, x2 = b.x, y2 = b.y - NH / 2 - 4, my = (y1 + y2) / 2;
        var conf = !!confirmedEdge[p + '>' + id];
        var hot = !conf && m[p].status === 'review' && (m[id].status === 'review' || m[id].status === 'probe');
        var cls = 'edge' + (conf ? ' confirmed' : hot ? ' hot' : '');
        var mk = conf ? 'ar-conf' : hot ? 'ar-hot' : 'ar';
        var path = el('path', { d: 'M' + x1 + ' ' + y1 + ' C' + x1 + ' ' + my + ' ' + x2 + ' ' + my + ' ' + x2 + ' ' + y2,
          'class': cls, 'marker-end': 'url(#' + mk + ')' }, gE);
        edges.push({ from: p, to: id, node: path });
      });
    });

    ids.forEach(function (id) {
      var st = m[id].status, p = pos[id];
      var g = el('g', { 'class': 'node ' + UI.STATUS[st].cls, transform: 'translate(' + (p.x - NW / 2) + ',' + (p.y - NH / 2) + ')', tabindex: 0, role: 'button',
        'aria-label': C[id].name + ' - ' + UI.STATUS[st].label }, gN);
      el('rect', { width: NW, height: NH, rx: 14 }, g);
      var t = el('text', { x: NW / 2, y: 25, 'text-anchor': 'middle', 'class': 'nt' }, g); t.textContent = C[id].name.length > 22 ? C[id].name.slice(0, 21) + '…' : C[id].name;
      var t2 = el('text', { x: NW / 2, y: 45, 'text-anchor': 'middle', 'class': 'ns' }, g);
      t2.textContent = m[id].score == null ? 'لم يُختبر' : Math.round(m[id].score * 100) + '% · ' + UI.STATUS[st].label;
      var title = el('title', {}, g); title.textContent = C[id].name;
      nodes[id] = g;
      function choose() { select(id); onSelect && onSelect(id); }
      g.addEventListener('click', choose);
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
      g.addEventListener('mouseenter', function () { focus(id); });
      g.addEventListener('mouseleave', function () { focus(current); });
    });

    var current = null;
    function focus(id) {
      var keep = {};
      if (id) { keep[id] = 1; E.prereqsDeep(id).forEach(function (x) { keep[x] = 1; }); deps(id).forEach(function (x) { keep[x] = 1; }); }
      Object.keys(nodes).forEach(function (k) { nodes[k].classList.toggle('dim', !!id && !keep[k]); });
      edges.forEach(function (e) { e.node.classList.toggle('dim', !!id && !(keep[e.from] && keep[e.to])); });
    }
    function deps(id, acc) { acc = acc || []; E.dependents(id).forEach(function (d) { if (acc.indexOf(d) < 0) { acc.push(d); deps(d, acc); } }); return acc; }
    function select(id) {
      current = id;
      Object.keys(nodes).forEach(function (k) { nodes[k].classList.toggle('sel', k === id); });
      focus(id);
    }
    if (selected) select(selected);
    return { select: select };
  }
  window.Graph = { render: render };
})();
