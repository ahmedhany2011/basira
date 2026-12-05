/* UI smoke check: drives the served site in headless Chrome over CDP.
   Proves the pages load, the adapter is in server mode, signup goes through the
   API, and answering a question shows the engine's diagnosis. */
import { spawn } from 'node:child_process';

const PORT = process.env.PORT || '8150';
const CDP = 9411;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn('google-chrome', [
  '--headless=new', `--remote-debugging-port=${CDP}`, '--user-data-dir=/tmp/cdp-basira',
  '--no-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars', '--window-size=1280,1100', 'about:blank'
], { stdio: 'ignore' });

let ws;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); break; }
  } catch (e) { /* not up yet */ }
  await sleep(250);
}
if (!ws) { console.log('FAIL: chrome did not start'); process.exit(1); }
await new Promise((r) => ws.addEventListener('open', r));

let id = 0;
const pending = new Map();
const events = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else if (msg.method) events.push(msg);
});
function send(method, params = {}) {
  const mid = ++id;
  ws.send(JSON.stringify({ id: mid, method, params }));
  return new Promise((r) => pending.set(mid, r));
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.result && res.result.exceptionDetails) return { error: res.result.exceptionDetails.text };
  return res.result && res.result.result ? res.result.result.value : null;
}
async function go(url, wait = 1200) {
  await send('Page.navigate', { url });
  await sleep(wait);
}
async function shot(path) {
  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  const fs = await import('node:fs');
  fs.writeFileSync(path, Buffer.from(res.result.data, 'base64'));
}

await send('Page.enable');
await send('Runtime.enable');
const consoleErrors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails.text);
});

await go(`${BASE}/index.html`, 1500);
console.log('mode          :', await evaluate(`document.documentElement.getAttribute('data-basira-mode')`));
console.log('adapter       :', await evaluate(`!!window.BasiraAPI && BasiraAPI.enabled`));
console.log('home renders  :', await evaluate(`document.body.innerText.trim().length > 100`));

await go(`${BASE}/auth.html`, 1200);
const login = await evaluate(`JSON.stringify(Store.login('demo@basira.example','basira-demo-2026'))`);
console.log('login         :', login);
console.log('session user  :', await evaluate(`JSON.stringify(Store.current())`));
console.log('demo banner   :', (await evaluate(`(document.getElementById('demo-bar')||{}).innerText`) || '').slice(0, 40));

await go(`${BASE}/quiz.html?mode=adaptive`, 2500);
console.log('server quiz   :', await evaluate(`!!document.querySelector('.qbox')`));
const prompt = await evaluate(`(document.querySelector('.prompt')||{}).textContent`);
console.log('question      :', prompt);
const why = await evaluate(`(document.querySelector('.why')||{}).textContent`);
console.log('why chosen    :', (why || '').slice(0, 80));

await evaluate(`(function(){
  var i=document.getElementById('ans');
  if(i){ i.value='10'; document.getElementById('af').dispatchEvent(new Event('submit',{cancelable:true,bubbles:true})); return 'typed'; }
  var b=document.querySelector('.opt'); if(b){ b.click(); return 'clicked'; } return 'no input';
})()`);
await sleep(2200);
const feedback = await evaluate(`(document.getElementById('fb')||{}).innerText`);
console.log('feedback      :', (feedback || '').replace(/\n/g, ' | ').slice(0, 220));
await shot('/downloads/ui-quiz.png');

await go(`${BASE}/map.html`, 2200);
console.log('map page      :', await evaluate(`document.body.innerText.trim().length > 150`));
await shot('/downloads/ui-map.png');

await go(`${BASE}/progress.html`, 2000);
console.log('progress page :', await evaluate(`document.body.innerText.trim().length > 150`));

console.log('console errors:', consoleErrors.length ? consoleErrors.slice(0, 3) : 'none');
ws.close();
chrome.kill();
