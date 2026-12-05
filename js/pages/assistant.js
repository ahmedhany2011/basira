window.BasiraPage = { init: function () {
  if (!UI.init('assistant', true)) return;
  var root = document.querySelector('#app .wrap'), u = Store.current();
  var K = 'basira.chat.' + u.email, MAX = 60;
  var msgs = [];
  try { msgs = JSON.parse(localStorage.getItem(K) || '[]'); } catch (e) { msgs = []; }
  if (!msgs.length) {
    msgs = [{ role: 'a', text: 'أهلًا ' + u.name + '. أنا مساعد بصيرة. أجاوب من محتوى المنصة فقط، ولا أخترع حلولًا.\nاسألني مثلًا: «ليه غلطت في الكسور؟» أو «اشرحلي الإشارات» أو «أراجع إيه الأول؟».' }];
  }
  var state = { lastConcept: null };

  root.innerHTML = '<div class="page-head"><h1>المساعد</h1><p>مساعد قاعدي يعمل داخل المتصفح، بلا خادم وبلا إنترنت: كل جواب يأتي من محتوى بصيرة (المفاهيم، أنواع الأخطاء وعلاجها، أخطاؤك المسجّلة، ومسار التعلم). إن لم يكن الجواب في المحتوى سيقول ذلك بصراحة.</p></div>' +
    '<div class="card chat"><div class="chat-log" id="log" aria-live="polite"></div>' +
    '<div class="chips chat-chips" id="chips"></div>' +
    '<form class="chat-form" id="f"><input id="q" autocomplete="off" aria-label="سؤالك" placeholder="اكتب سؤالك… مثل: امتى أبدأ المعادلات؟"><button class="btn" type="submit">إرسال</button></form>' +
    '<div class="row" style="justify-content:space-between;margin-top:10px;flex-wrap:wrap;gap:8px"><span class="mut small">محادثتك تُحفظ في متصفحك فقط.</span><button class="btn small ghost" id="clear" type="button">مسح المحادثة</button></div></div>';

  var log = document.getElementById('log'), input = document.getElementById('q'), form = document.getElementById('f');

  var CHIPS = ['ليه غلطت في الكسور؟', 'اشرحلي الإشارات', 'إيه اللي أراجعه الأول؟', 'امتى أبدأ المعادلات؟', 'مستواي فين؟', 'إيه أكتر أخطائي؟'];
  document.getElementById('chips').innerHTML = CHIPS.map(function (c) {
    return '<button type="button" class="chip" data-ask="' + UI.esc(c) + '">' + UI.esc(c) + '</button>';
  }).join('');
  Array.prototype.forEach.call(document.querySelectorAll('[data-ask]'), function (b) {
    b.onclick = function () { ask(b.getAttribute('data-ask')); };
  });

  function bubble(m) {
    var d = document.createElement('div');
    d.className = m.role === 'u' ? 'asst-u' : ('asst-a' + (m.kind === 'fallback' ? ' no' : ''));
    if (m.role === 'u') { d.textContent = m.text; }
    else {
      d.innerHTML = String(m.text).split('\n').map(function (p) { return '<p>' + UI.rich(p) + '</p>'; }).join('') +
        ((m.actions || []).length ? '<div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap">' +
          m.actions.map(function (x) { return '<a class="btn small ghost" href="' + UI.esc(x.href) + '">' + UI.esc(x.label) + '</a>'; }).join('') + '</div>' : '');
    }
    return d;
  }
  function paint() {
    log.innerHTML = '';
    msgs.forEach(function (m) { log.appendChild(bubble(m)); });
    log.scrollTop = log.scrollHeight;
  }
  function save() {
    if (msgs.length > MAX) msgs = msgs.slice(msgs.length - MAX);
    try { localStorage.setItem(K, JSON.stringify(msgs)); } catch (e) {}
  }
  function ask(text) {
    text = String(text || '').trim();
    if (!text) return;
    msgs.push({ role: 'u', text: text });
    var r = Assistant.reply(text, {
      attempts: Store.attempts(),
      mastery: Engine.mastery(Store.attempts()),
      path: Engine.buildPath(Engine.analyze(Store.attempts())),
      lastConcept: state.lastConcept
    });
    if (r.concept) state.lastConcept = r.concept;
    msgs.push({ role: 'a', text: r.text, actions: r.actions || [], kind: r.kind, intent: r.intent });
    save(); paint();
    input.value = ''; input.focus();
  }

  form.onsubmit = function (e) { e.preventDefault(); ask(input.value); };
  document.getElementById('clear').onclick = function () {
    msgs = [{ role: 'a', text: 'مسحنا المحادثة. اسأل من جديد وقت ما تحب.' }];
    state.lastConcept = null; save(); paint(); input.focus();
  };
  paint();
  input.focus();
}};
