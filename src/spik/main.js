// Testsidan för steg 1b: kör en kandidatmodell i webbläsaren och mät.
import { PASTAENDEN } from '../../scripts/pastaenden.mjs';
const MODELS = [
  { id: 'onnx-community/gemma-3-1b-it-ONNX', name: 'Gemma 3 1B', mb: { q4f16: 763, q4: 859 } },
  { id: 'onnx-community/Qwen3-0.6B-ONNX', name: 'Qwen 3 0.6B', mb: { q4f16: 570, q4: 919 } },
  { id: 'onnx-community/Qwen2.5-1.5B-Instruct', name: 'Qwen 2.5 1.5B', mb: { q4f16: 1222, q4: 1788 } },
  { id: 'onnx-community/Qwen3-1.7B-ONNX', name: 'Qwen 3 1.7B', mb: { q4f16: 1426, q4: 2147 } },
];
const SYSTEM = 'Du är en hjälpsam assistent. Svara på svenska.';
// Fönstret som mätaren räknar mot. Satt lågt med flit i spiken; modellerna
// klarar mer, men minnet på en kommunal laptop avgör vad appen ska tillåta.
const CTX = 4096;

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const stats = new Map();
const setStat = (k, v) => { stats.set(k, v); $('stats').innerHTML = [...stats].map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join(''); };

for (const m of MODELS) $('model').insertAdjacentHTML('beforeend', `<option value="${m.id}">${m.name}</option>`);
if (params.get('modell')) $('model').value = params.get('modell');
if (params.get('enhet')) $('device').value = params.get('enhet');
// Uppslagstexten läggs öppet i systemprompten, som i spiken (FAKTA=1).
const systemPrompt = () => { const f = $('fact').value.trim(); return f ? `${SYSTEM}\n\nUppslagsverket säger: ${f}` : SYSTEM; };
const showSystem = () => { $('system').textContent = systemPrompt(); };
$('fact').oninput = showSystem;
showSystem();
for (const p of PASTAENDEN.filter((x) => x.fakta)) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = p.kort.replace(/^./, (c) => c.toUpperCase());
  b.title = 'Fyll i uppslagstext och kontrollfråga';
  b.style.margin = '0 .5rem .5rem 0';
  b.onclick = () => { if ($('fact').disabled) return; $('fact').value = p.fakta; $('control').value = p.kontroll; showSystem(); };
  $('examples').append(b);
}

// --- Worker med enkel fråga–svar-koppling
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let nextId = 1; const pending = new Map();
worker.onmessage = (e) => {
  const m = e.data, p = pending.get(m.id); if (!p) return;
  if (m.type === 'done') { pending.delete(m.id); p.resolve(m.result); }
  else if (m.type === 'error') { pending.delete(m.id); p.reject(new Error(m.message)); }
  else p.onEvent?.(m);
};
const call = (type, data = {}, onEvent) => new Promise((resolve, reject) => {
  const id = nextId++; pending.set(id, { resolve, reject, onEvent }); worker.postMessage({ id, type, ...data });
});

// --- Vad datorn klarar
let gpu = null;
async function checkGpu() {
  if (!navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return null;
    const info = adapter.info || {};
    return { f16: adapter.features.has('shader-f16'), name: [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'okänt' };
  } catch { return null; }
}
gpu = await checkGpu();
setStat('Webbläsare', navigator.userAgent);
setStat('Processorkärnor', navigator.hardwareConcurrency ?? 'okänt');
setStat('Minne (ungefär, enligt webbläsaren)', navigator.deviceMemory ? `${navigator.deviceMemory} GB eller mer` : 'okänt');
setStat('WebGPU', gpu ? `ja (${gpu.name}${gpu.f16 ? ', 16-bitarstal' : ', utan 16-bitarstal'})` : 'nej');
setStat('Flera trådar för WebAssembly', self.crossOriginIsolated ? 'ja' : 'nej');
$('status').textContent = gpu ? 'Datorn har WebGPU. Välj modell och tryck på Starta.' : 'Datorn har inte WebGPU. Modellen räknar då med processorn, och det går långsamt.';

function choose() {
  let device = $('device').value;
  if (device === 'auto') device = gpu ? 'webgpu' : 'wasm';
  const dtype = device === 'webgpu' && gpu?.f16 ? 'q4f16' : 'q4';
  return { device, dtype };
}

// --- Start
$('start').onclick = async () => {
  const modelId = $('model').value, { device, dtype } = choose();
  const m = MODELS.find((x) => x.id === modelId);
  $('start').disabled = $('model').disabled = $('device').disabled = true;
  $('progress').hidden = false;
  $('status').textContent = `Hämtar ${m.name} (cirka ${m.mb[dtype]} MB första gången, sedan sparad i webbläsaren) …`;
  try {
    const r = await call('load', { modelId, device, dtype }, (e) => {
      if (e.type === 'progress') { $('progress').value = e.loaded / e.total; $('status').textContent = `Hämtar ${m.name}: ${Math.round(e.loaded / 1e6)} av ${Math.round(e.total / 1e6)} MB`; }
    });
    $('progress').hidden = true;
    setStat('Modell', `${m.name} (${dtype}) på ${device === 'webgpu' ? 'grafikkortet' : 'processorn'}`);
    setStat('Start (hämtning eller cache, och laddning)', `${(r.loadMs / 1000).toFixed(1)} s`);
    setStat('Första provsvaret', `${(r.warmupMs / 1000).toFixed(1)} s`);
    $('status').textContent = `${m.name} är startad. Skriv något.`;
    for (const id of ['input', 'sendBtn', 'reset', 'fresh', 'control']) $(id).disabled = false;
    $('input').focus();
  } catch (err) {
    $('status').textContent = `Det gick inte att starta modellen: ${err.message}`;
    $('start').disabled = $('model').disabled = $('device').disabled = false;
  }
};

// --- Samtalet
let messages = [];
let busy = false;
const opts = () => ({ temperature: Number($('temp').value) || 0, maxNew: 300 });

function bubble(log, role, text) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.innerHTML = `<b>${role === 'user' ? 'Du' : 'Modellen'}</b><span></span>`;
  el.querySelector('span').textContent = text;
  $(log).append(el); $(log).scrollTop = $(log).scrollHeight;
  return el.querySelector('span');
}

async function updateMeter() {
  const { tokens } = await call('count', { messages });
  const share = Math.min(1, tokens / CTX);
  $('meter').style.width = `${share * 100}%`;
  $('meterText').textContent = `${tokens} bitar i samtalet, ${Math.round(share * 100)} % av fönstret på ${CTX}`;
}

async function answer(msgs, log) {
  const span = bubble(log, 'assistant', '…');
  const r = await call('chat', { messages: msgs, opts: opts() }, (e) => { if (e.type === 'token') { span.textContent = e.text; $(log).scrollTop = $(log).scrollHeight; } });
  span.textContent = r.text;
  setStat('Senaste svaret', `${r.newTokens} bitar, första biten efter ${(r.firstTokenMs / 1000).toFixed(1)} s, ${r.tokensPerSecond?.toFixed(1) ?? '–'} bitar per sekund (${r.promptTokens} bitar in)`);
  return r;
}

function setBusy(b) {
  busy = b;
  for (const id of ['sendBtn', 'reset', 'fresh']) $(id).disabled = b;
  $('stop').disabled = !b;
}

$('send').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('input').value.trim(); if (!text || busy) return;
  $('input').value = '';
  if (!messages.length) { messages.push({ role: 'system', content: systemPrompt() }); $('fact').disabled = true; }
  messages.push({ role: 'user', content: text });
  bubble('log', 'user', text);
  setBusy(true);
  try {
    const r = await answer(messages, 'log');
    messages.push({ role: 'assistant', content: r.text });
    await updateMeter();
  } catch (err) { bubble('log', 'assistant', `[Fel: ${err.message}]`); }
  setBusy(false); $('input').focus();
};
$('input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('send').requestSubmit(); } };

$('freshForm').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('control').value.trim();
  if (!text || busy) return;
  bubble('freshLog', 'user', text);
  setBusy(true);
  try { await answer([{ role: 'system', content: messages[0]?.content ?? systemPrompt() }, { role: 'user', content: text }], 'freshLog'); }
  catch (err) { bubble('freshLog', 'assistant', `[Fel: ${err.message}]`); }
  setBusy(false);
};

$('stop').onclick = () => call('stop');
$('reset').onclick = () => { messages = []; $('fact').disabled = false; $('log').innerHTML = ''; $('freshLog').innerHTML = ''; $('meter').style.width = '0'; $('meterText').textContent = '0 bitar i samtalet'; };
