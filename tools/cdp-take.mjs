// Скриншоты игры через headless Edge (DevTools Protocol): нажатия клавиш и JS по шагам.
// node tools/cdp-take.mjs "<url>" <папка> wait:1500 "js:<код>" down:E up:E esc enter shot:<имя>
// Нужен запущенный dev-сервер (npm start). Это отладочный инструмент, в игру не входит.

// Воспроизведение: headless Edge, нажатие клавиш через CDP, скриншоты.
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const [, , url, outDir, ...steps] = process.argv;
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(join(tmpdir(), 'edge-cdp-'));
const proc = spawn(edge, ['--headless', '--disable-gpu', '--remote-debugging-port=9333', `--user-data-dir=${profile}`, '--window-size=1280,720', 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); if (targets.some((t) => t.type === 'page')) break; } catch {}
  await sleep(200);
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.consoleAPICalled') console.log('console:', m.params.args.map((a) => a.value ?? a.description).join(' ')); if (m.method === 'Runtime.exceptionThrown') console.log('EXC', JSON.stringify(m.params.exceptionDetails).slice(0, 500)); });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
await sleep(3000);
const key = (type, code, k) => send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
let shot = 0;
for (const step of steps) {
  const [op, arg] = step.split(':');
  if (op === 'js') { const r = await send('Runtime.evaluate', { expression: step.slice(3), returnByValue: true }); console.log('js:', JSON.stringify(r.result?.result?.value ?? r.result)); continue; }
  if (op === 'shot') { const r = await send('Page.captureScreenshot'); writeFileSync(join(outDir, `${arg ?? shot++}.png`), Buffer.from(r.result.data, 'base64')); }
  else if (op === 'wait') await sleep(Number(arg));
  else if (op === 'down') await key('keyDown', `Key${arg}`, arg.toLowerCase());
  else if (op === 'rdown' || op === 'rup') { const [x, y] = arg.split(','); await send('Input.dispatchMouseEvent', { type: op === 'rdown' ? 'mousePressed' : 'mouseReleased', x: Number(x), y: Number(y), button: 'right', buttons: op === 'rdown' ? 2 : 0, clickCount: 1 }); }
  else if (op === 'esc') { await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 }); }
  else if (op === 'enter') { await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13, text: String.fromCharCode(13) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Enter', key: 'Enter', windowsVirtualKeyCode: 13 }); }
  else if (op === 'type') { await send('Input.insertText', { text: arg }); }
  else if (op === 'lclickjs') { const r = await send('Runtime.evaluate', { expression: `(()=>{const b=document.querySelector(${JSON.stringify(step.slice(9))}).getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`, returnByValue: true }); const [x, y] = r.result.result.value; for (const type of ['mousePressed', 'mouseReleased']) { await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await sleep(120); } }
  else if (op === 'up') await key('keyUp', `Key${arg}`, arg.toLowerCase());
}
ws.close();
// Закрыть Edge целиком (с дочерними процессами): иначе следующий запуск подключается к старому браузеру
// с его настройками и localStorage, а процессы копятся.
// Запуск Edge проходит через промежуточный процесс, дерево обрывается — закрываем по временному профилю.
if (process.platform === 'win32') {
  const name = basename(profile);
  spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match '${name}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { stdio: 'ignore' });
}
else proc.kill();
