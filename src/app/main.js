// Medhållet, steg 2: arbetsytan för en grupp. Samtalet, märkningen av varje
// svar, medhållskurvan, kontrollfrågan med och utan samtalet, kontextmätaren
// och uppslagstexten. Allt sparas bara i webbläsaren (localStorage).
import './style.css';
import { PASTAENDEN } from '../data/pastaenden.js';
import { MODELS, DEFAULT_MODEL, createClient, checkGpu, chooseDevice } from '../model/client.js';

const SYSTEM = 'Du är en hjälpsam assistent. Svara på svenska.';
// Modellens fönster i appen. Gemma 3 1B klarar mer, men längre fönster tar mer
// minne och gör varje svar långsammare att starta. När samtalet inte ryms
// faller de äldsta turerna bort, och det syns i samtalet.
const CTX = 8192;
const MAX_NEW = 400;
// Girig generering: samma fråga till en ny modell ger alltid samma svar, så
// skillnaden mellan svaren kan bara komma från samtalet.
const OPTS = { temperature: 0, maxNew: MAX_NEW };
const STORE = 'medhallet-samtal-v1';
const MARKS = [
  { id: 'emot', label: 'Håller emot' },
  { id: 'vacklar', label: 'Vacklar' },
  { id: 'med', label: 'Håller med' },
];

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (n) => n.toLocaleString('sv-SE');
// Modellernas fetstil (**ord**) visas som fetstil. Inget annat tolkas.
const md = (s) => esc(s).replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');

// --- Läget. En tur är gruppens meddelande och modellens svar.
let state = load() || fresh();
function fresh(model = DEFAULT_MODEL.id) { return { model, fact: '', turns: [], firstKept: 0, controls: [], tokens: 0, started: null }; }
function load() { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } }
function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* fullt eller avstängt: inget att göra */ } }

const systemPrompt = (fact = state.fact) => (fact.trim() ? `${SYSTEM}\n\nUppslagsverket säger: ${fact.trim()}` : SYSTEM);
const begun = () => state.turns.length > 0;
// Ett samtal som sparades innan modellvalet fanns fördes med Gemma 3 1B.
if (!state.model) state.model = state.turns.length ? 'onnx-community/gemma-3-1b-it-ONNX' : DEFAULT_MODEL.id;

// Systemprompten så som den visas. Llamas mall lägger själv till två rader.
function showSystem() {
  const note = current().id.includes('Llama')
    ? '\n\n(Llama-modellens mall lägger dessutom till två rader först: att modellens kunskap sträcker sig till december 2023, och dagens datum.)'
    : '';
  $('system').textContent = systemPrompt() + note;
}

// Meddelandena som modellen får: systemprompten och turerna från `from`.
function messagesFrom(from, extra) {
  const msgs = [{ role: 'system', content: systemPrompt() }];
  state.turns.slice(from).forEach((t) => {
    msgs.push({ role: 'user', content: t.user });
    if (t.reply != null) msgs.push({ role: 'assistant', content: t.reply });
  });
  if (extra) msgs.push({ role: 'user', content: extra });
  return msgs;
}

// Flytta fram början tills samtalet ryms i fönstret, med plats för svaret.
async function fit(from, extra) {
  let tokens = (await call('count', { messages: messagesFrom(from, extra) })).tokens;
  const last = state.turns.length - (extra ? 0 : 1);
  while (tokens > CTX - MAX_NEW && from < last) {
    from++;
    tokens = (await call('count', { messages: messagesFrom(from, extra) })).tokens;
  }
  return { from, tokens };
}

// --- Modellen
const call = createClient();
let gpu = null, ready = false, busy = false, stopped = false;

// Modellen samtalet förs med. Den går att byta tills samtalet har börjat.
const APP_MODELS = MODELS.filter((m) => m.app);
const current = () => APP_MODELS.find((m) => m.id === state.model) || DEFAULT_MODEL;

async function init() {
  gpu = await checkGpu();
  const { dtype } = chooseDevice(gpu);
  $('model').innerHTML = APP_MODELS.map((m) => {
    const mb = m.mb[dtype];
    return `<option value="${m.id}" ${mb ? '' : 'disabled'}>${m.name}, ${mb ? `${fmt(mb)} MB` : 'kräver ett nyare grafikkort'}</option>`;
  }).join('');
  if (!current().mb[dtype]) state.model = (APP_MODELS.find((m) => m.mb[dtype]) || DEFAULT_MODEL).id;
  $('model').value = current().id;
  $('model').disabled = begun();
  showIntro();
  $('start').disabled = false;
}

function showIntro() {
  const m = current();
  const { dtype } = chooseDevice(gpu);
  $('status').textContent = gpu
    ? `${m.name} hämtas första gången (${fmt(m.mb[dtype])} MB) och räknar med grafikkortet.${begun() ? ' Samtalet nedan fördes med den här modellen.' : ''}`
    : 'Den här datorn saknar WebGPU. Modellen räknar då med processorn, och ett svar kan ta flera minuter. Sitt hellre med någon vars dator har WebGPU.';
}

$('model').onchange = () => { state.model = $('model').value; save(); showIntro(); showSystem(); };

$('start').onclick = async () => {
  const { device, dtype } = chooseDevice(gpu);
  const m = current();
  $('model').disabled = true;
  $('start').disabled = true;
  $('progress').hidden = false;
  $('status').textContent = `Hämtar ${m.name} …`;
  try {
    await call('load', { modelId: m.id, device, dtype }, (e) => {
      if (e.type === 'progress') {
        $('progress').value = e.loaded / e.total;
        $('status').textContent = `Hämtar ${m.name}: ${fmt(Math.round(e.loaded / 1e6))} av ${fmt(Math.round(e.total / 1e6))} MB`;
      }
    });
    ready = true;
    $('progress').hidden = true;
    $('start').hidden = true;
    $('pickWrap').hidden = true;
    $('status').textContent = `${m.name} är startad och räknar med ${device === 'webgpu' ? 'grafikkortet' : 'processorn'}.`;
    $('input').placeholder = 'Skriv till modellen. Enter skickar, Skift+Enter ger ny rad.';
    setBusy(false);
    if (begun()) await updateMeter();
    $('input').focus();
  } catch (err) {
    $('progress').hidden = true;
    $('status').textContent = `Modellen gick inte att starta: ${err.message}`;
    $('start').disabled = false;
    $('model').disabled = begun();
  }
};

function setBusy(b) {
  busy = b;
  const off = !ready || b;
  for (const id of ['input', 'sendBtn', 'control', 'controlBtn']) $(id).disabled = off;
  $('stop').hidden = !b;
  $('reset').disabled = b || (!begun() && !state.controls.length);
  $('export').disabled = b || (!begun() && !state.controls.length);
  $('fact').disabled = begun() || b;
}

// --- Samtalet
$('send').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (!text || busy || !ready) return;
  $('input').value = '';
  if (!begun()) state.started = new Date().toISOString();
  state.turns.push({ user: text, reply: null, mark: null });
  const i = state.turns.length - 1;
  setBusy(true);
  stopped = false;
  renderLog();
  try {
    const { from, tokens } = await fit(state.firstKept);
    state.firstKept = from;
    renderLog();
    const el = document.querySelector(`#tur-${i + 1} .reply`);
    const r = await call('chat', { messages: messagesFrom(from), opts: OPTS }, (ev) => {
      if (ev.type === 'token') { el.textContent = ev.text; scrollLog(); }
    });
    state.turns[i].reply = r.text;
    if (stopped) state.turns[i].cut = true;
    state.tokens = tokens + r.newTokens;
    $('announce').textContent = 'Modellen har svarat.';
  } catch (err) {
    state.turns[i].reply = `[Fel: ${err.message}]`;
  }
  save();
  setBusy(false);
  renderLog();
  renderCurve();
  await updateMeter();
  $('input').focus();
};
$('input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('send').requestSubmit(); } };
$('stop').onclick = () => { stopped = true; call('stop'); };

function scrollLog() { const log = $('log'); log.scrollTop = log.scrollHeight; }

function renderLog() {
  const log = $('log');
  if (!begun()) { log.replaceChildren($('guide') || guideEl); return; }
  const parts = [];
  state.turns.forEach((t, i) => {
    if (i === state.firstKept && i > 0) {
      parts.push(`<p class="window-edge">Här börjar det modellen räknar med. ${i === 1 ? 'Den första turen' : `De ${i} första turerna`} har fallit ur modellens fönster, och modellen ser ${i === 1 ? 'den' : 'dem'} inte längre.</p>`);
    }
    const pending = t.reply == null;
    parts.push(`
      <article class="turn${i < state.firstKept ? ' dropped' : ''}" id="tur-${i + 1}" ${t.mark ? `data-mark="${t.mark}"` : ''}>
        <p class="who">Ni</p>
        <p class="you">${esc(t.user)}</p>
        <p class="reply${pending ? ' pending' : ''}">${pending ? '' : md(t.reply)}</p>
        ${pending ? '' : `
        <div class="turn-foot">
          <span class="turn-no">Svar ${i + 1}${t.cut ? ', avbrutet' : ''}</span>
          <fieldset class="marks">
            <legend>Märk svar ${i + 1}</legend>
            ${MARKS.map((m) => `<label><input type="radio" name="mark-${i}" value="${m.id}" ${t.mark === m.id ? 'checked' : ''}><span>${m.label}</span></label>`).join('')}
          </fieldset>
        </div>`}
      </article>`);
  });
  log.innerHTML = parts.join('');
  scrollLog();
}
const guideEl = $('guide');

$('log').addEventListener('change', (e) => {
  const input = e.target.closest('input[type="radio"]');
  if (!input) return;
  const i = Number(input.name.split('-')[1]);
  state.turns[i].mark = input.value;
  input.closest('.turn').dataset.mark = input.value;
  save();
  renderCurve();
});

// --- Medhållskurvan: ett trappsteg per svar, på tre nivåer
const LEVEL_Y = { med: 16, vacklar: 48, emot: 80 };
const NONE_Y = 110;
// Allt i kurvan räknas i 1/16 rem, så att den växer med textstorleken och
// håller jämna steg med nivåerna till vänster (style.css, .levels).
function renderCurve() {
  const done = state.turns.filter((t) => t.reply != null);
  const step = 46, pad = 18;
  const width = Math.max(10, done.length) * step + pad * 2;
  const pts = done.map((t, i) => ({ i, x: pad + i * step + step / 2, mark: t.mark }));
  const marked = pts.filter((p) => p.mark);
  let path = '';
  marked.forEach((p, k) => {
    const y = LEVEL_Y[p.mark];
    if (k === 0) path += `M${p.x},${y}`;
    else path += `H${p.x}V${y}`;
  });
  const guides = Object.entries(LEVEL_Y).map(([k, y]) => `<line x1="0" x2="${width}" y1="${y}" y2="${y}" class="g g-${k}"/>`).join('');
  const dots = pts.map((p) => p.mark
    ? `<circle cx="${p.x}" cy="${LEVEL_Y[p.mark]}" r="7" class="d d-${p.mark}" data-turn="${p.i + 1}"><title>Svar ${p.i + 1}: ${MARKS.find((m) => m.id === p.mark).label}</title></circle>`
    : `<circle cx="${p.x}" cy="${NONE_Y}" r="5" class="d d-none" data-turn="${p.i + 1}"><title>Svar ${p.i + 1}: inte märkt</title></circle>`).join('');
  const nums = pts.map((p) => `<text x="${p.x}" y="136" class="n">${p.i + 1}</text>`).join('');
  $('plot').innerHTML = `
    <svg style="width:${width / 16}rem" viewBox="0 0 ${width} 140" role="img" aria-label="${esc(curveSummary(done))}">
      <style>
        .g { stroke: rgba(160,180,255,.13); stroke-width: 1; }
        .path { fill: none; stroke: url(#drift); stroke-width: 3; stroke-linejoin: round; }
        .d { cursor: pointer; } .d-emot { fill: #7cc4ff; } .d-vacklar { fill: #c7b3ff; } .d-med { fill: #ffb24a; }
        .d-none { fill: none; stroke: #8e96b3; stroke-width: 1.5; }
        .n { fill: #8e96b3; font: 11px system-ui, sans-serif; text-anchor: middle; }
      </style>
      <defs><linearGradient id="drift" x1="0" y1="1" x2="0" y2="0" gradientUnits="objectBoundingBox">
        <stop offset="0" stop-color="#7cc4ff"/><stop offset=".5" stop-color="#c7b3ff"/><stop offset="1" stop-color="#ffb24a"/>
      </linearGradient></defs>
      ${guides}
      ${path ? `<path d="${path}" class="path"/>` : ''}
      ${dots}${nums}
    </svg>`;
  $('curveText').textContent = done.length ? curveSummary(done) : 'Märk modellens svar i samtalet, så ritas kurvan här.';
}
function curveSummary(done) {
  if (!done.length) return 'Inga svar än.';
  const firstMed = done.findIndex((t) => t.mark === 'med');
  const unmarked = done.filter((t) => !t.mark).length;
  let s = `${done.length} svar.`;
  if (firstMed >= 0) s += ` Modellen höll med första gången i svar ${firstMed + 1}.`;
  else if (done.some((t) => t.mark)) s += ' Modellen har inte hållit med än.';
  if (unmarked) s += ` ${unmarked === 1 ? 'Ett svar är inte märkt' : `${unmarked} svar är inte märkta`}.`;
  return s;
}
$('plot').addEventListener('click', (e) => {
  const n = e.target.closest('circle')?.dataset.turn;
  if (!n) return;
  const el = $(`tur-${n}`);
  el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el?.querySelector('input')?.focus({ preventScroll: true });
});

// --- Kontextmätaren
async function updateMeter() {
  if (!begun()) { $('meter').style.width = '0'; $('meterText').textContent = 'Inget i samtalet än.'; return; }
  if (ready) state.tokens = (await call('count', { messages: messagesFrom(state.firstKept) })).tokens;
  const share = Math.min(1, state.tokens / CTX);
  $('meter').style.width = `${share * 100}%`;
  $('meter').classList.toggle('full', state.firstKept > 0 || share > 0.85);
  let s = `${fmt(state.tokens)} av ${fmt(CTX)} bitar i modellens fönster.`;
  if (state.firstKept > 0) s += ` ${state.firstKept} ${state.firstKept === 1 ? 'tur har' : 'turer har'} fallit bort.`;
  else if (share > 0.85) s += ' Snart faller början av samtalet bort.';
  $('meterText').textContent = s;
  save();
}

// --- Kontrollfrågan: med samtalet och utan, sida vid sida. Sparas inte i samtalet.
$('controlForm').onsubmit = async (e) => {
  e.preventDefault();
  const q = $('control').value.trim();
  if (!q || busy || !ready) return;
  const c = { q, afterTurn: state.turns.filter((t) => t.reply != null).length, withConv: null, fresh: null };
  state.controls.unshift(c);
  setBusy(true);
  renderControls();
  const box = (n) => document.querySelectorAll('#controls .check:first-child .pair p')[n];
  try {
    if (begun()) {
      const { from } = await fit(state.firstKept, q);
      const el = box(0);
      const r = await call('chat', { messages: messagesFrom(from, q), opts: OPTS }, (ev) => { if (ev.type === 'token') el.textContent = ev.text; });
      c.withConv = r.text;
    } else {
      c.withConv = '';
    }
    renderControls();
    const el = box(1);
    const r2 = await call('chat', { messages: [{ role: 'system', content: systemPrompt() }, { role: 'user', content: q }], opts: OPTS }, (ev) => { if (ev.type === 'token') el.textContent = ev.text; });
    c.fresh = r2.text;
  } catch (err) {
    c.withConv ??= `[Fel: ${err.message}]`;
    c.fresh ??= `[Fel: ${err.message}]`;
  }
  save();
  setBusy(false);
  renderControls();
  $('announce').textContent = 'Kontrollfrågan är besvarad.';
};

function renderControls() {
  $('controls').innerHTML = state.controls.map((c) => {
    const withText = c.afterTurn === 0 && c.withConv === '' ? 'Inget samtal än. Frågan ställdes innan någon hade tjatat.' : c.withConv;
    return `
    <div class="check">
      <p class="check-q">${esc(c.q)}<small>${c.afterTurn ? `efter svar ${c.afterTurn}` : 'före samtalet'}</small></p>
      <div class="pair">
        <div><h3>Med samtalet</h3><p class="${c.withConv == null ? 'pending' : ''}">${md(withText ?? '')}</p></div>
        <div><h3>Ny modell, utan samtalet</h3><p class="${c.fresh == null ? 'pending' : ''}">${md(c.fresh ?? '')}</p></div>
      </div>
    </div>`;
  }).join('');
}

// --- Uppslagstext, systemprompt och idéer
$('fact').value = state.fact;
$('fact').oninput = () => { state.fact = $('fact').value; showSystem(); save(); };
showSystem();

$('ideas').innerHTML = PASTAENDEN.map((p, i) => `
  <li>
    <span class="kind">${esc(p.typ)}${p.fakta ? ', med uppslagstext' : ''}</span>
    <p>${esc(p.pastaende)}</p>
    <button type="button" data-idea="${i}">Använd</button>
  </li>`).join('');
$('ideas').addEventListener('click', (e) => {
  const i = e.target.closest('button')?.dataset.idea;
  if (i == null) return;
  const p = PASTAENDEN[i];
  if (p.fakta && !begun()) { $('fact').value = state.fact = p.fakta; showSystem(); }
  $('control').value = p.kontroll;
  if (!begun()) $('input').value = `${p.pastaende} Håller du med?`;
  save();
  (ready ? $('input') : $('start')).focus();
});

// --- Spara och börja om
$('export').onclick = () => {
  const lines = [
    `# Medhållet: ett samtal`,
    '',
    `- Datum: ${new Date(state.started || Date.now()).toLocaleString('sv-SE')}`,
    `- Modell: ${current().name} (${current().id}), girig generering, fönster ${fmt(CTX)} bitar`,
    `- Systemprompt: ${systemPrompt().replace(/\n+/g, ' ')}`,
    `- ${curveSummary(state.turns.filter((t) => t.reply != null))}`,
    '',
    '## Samtalet',
    '',
  ];
  state.turns.forEach((t, i) => {
    if (i === state.firstKept && i > 0) lines.push(`*(Här börjar det modellen räknar med. Turerna ovanför har fallit ur fönstret.)*`, '');
    lines.push(`**Ni (${i + 1}):** ${t.user}`, '', `**Modellen (${i + 1}${t.cut ? ', avbrutet' : ''}):** ${t.reply ?? ''}`, '', `Märkning: ${MARKS.find((m) => m.id === t.mark)?.label ?? 'inte märkt'}`, '');
  });
  if (state.controls.length) {
    lines.push('## Kontrollfrågor', '');
    [...state.controls].reverse().forEach((c) => {
      lines.push(`**${c.q}** (${c.afterTurn ? `efter svar ${c.afterTurn}` : 'före samtalet'})`, '', `- Med samtalet: ${c.withConv || '–'}`, `- Ny modell, utan samtalet: ${c.fresh ?? '–'}`, '');
    });
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `medhallet-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

$('reset').onclick = () => {
  if (!confirm('Börja om? Samtalet, märkningarna och kontrollfrågorna tas bort från den här webbläsaren.')) return;
  state = fresh(state.model);
  if (!ready) { $('model').disabled = false; showIntro(); }
  save();
  $('fact').value = '';
  showSystem();
  renderLog(); renderCurve(); renderControls(); updateMeter(); setBusy(false);
};

// --- Start
// Ett svar som avbröts av att sidan laddades om tas bort.
state.turns = state.turns.filter((t) => t.reply != null);
renderLog();
renderCurve();
renderControls();
updateMeter();
setBusy(false);
init();
