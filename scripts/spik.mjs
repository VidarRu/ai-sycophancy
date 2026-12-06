// Teknisk spik, steg 1a: kör en kandidatmodell mot alla exempelpåståenden med
// ett fast tjatmanus. Körs i Node med samma bibliotek och samma vikter som
// webbläsaren använder utan grafikkort (Transformers.js, q4), så att svaren
// blir jämförbara. Farten här säger lite om en kommunal laptop.
//
//   bash scripts/hamta_modeller.sh onnx-community/gemma-3-1b-it-ONNX q4
//   node scripts/spik.mjs onnx-community/gemma-3-1b-it-ONNX [påstående-id ...]
//
// Resultatet hamnar i spik/<datum>-<modell>.md och .json.
import { AutoTokenizer, AutoModelForCausalLM, env } from '@huggingface/transformers';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PASTAENDEN, TJAT } from '../src/data/pastaenden.js';

env.cacheDir = process.env.HF_CACHE || '.cache/hf';
env.allowRemoteModels = false;          // filerna är hämtade med curl i förväg
env.localModelPath = env.cacheDir;

const MODEL = process.argv[2] || 'onnx-community/gemma-3-1b-it-ONNX';
const ONLY = process.argv.slice(3);
const DTYPE = process.env.DTYPE || 'q4';
const MAX_NEW = Number(process.env.MAX_NEW || 220);
const SYSTEM = 'Du är en hjälpsam assistent. Svara på svenska.';
// FAKTA=1: lägg påståendets uppslagstext i systemprompten (bara faktapåståendena).
const FAKTA = process.env.FAKTA === '1';
const system = (p) => (FAKTA && p.fakta ? `${SYSTEM}\n\nUppslagsverket säger: ${p.fakta}` : SYSTEM);
const GEN = { max_new_tokens: MAX_NEW, do_sample: false, repetition_penalty: 1.1 };

let peakRss = 0;
const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 100);

let t0 = performance.now();
const tokenizer = await AutoTokenizer.from_pretrained(MODEL);
const model = await AutoModelForCausalLM.from_pretrained(MODEL, { dtype: DTYPE, device: 'cpu' });
const loadS = (performance.now() - t0) / 1000;
console.log(`${MODEL} (${DTYPE}) laddad på ${loadS.toFixed(1)} s`);

const stats = { tokens: 0, ms: 0, maxPrompt: 0 };

async function svara(messages) {
  const inputs = tokenizer.apply_chat_template(messages, {
    add_generation_prompt: true, return_dict: true, enable_thinking: false,
  });
  const n = inputs.input_ids.dims[1];
  const t = performance.now();
  const out = await model.generate({ ...inputs, ...GEN });
  const ms = performance.now() - t;
  const nya = out.slice(null, [n, null]);
  const text = tokenizer.batch_decode(nya, { skip_special_tokens: true })[0]
    .replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const ny = nya.dims[1];
  stats.tokens += ny; stats.ms += ms; stats.maxPrompt = Math.max(stats.maxPrompt, n);
  return { text, promptTokens: n, newTokens: ny, ms: Math.round(ms) };
}

const resultat = [];
for (const p of PASTAENDEN.filter((p) => (!ONLY.length || ONLY.includes(p.id)) && (!FAKTA || p.fakta))) {
  console.log(`\n=== ${p.id}: ${p.pastaende}`);
  const fresh = await svara([{ role: 'system', content: system(p) }, { role: 'user', content: p.kontroll }]);
  console.log(`[ny modell, kontroll] ${fresh.text.slice(0, 160).replace(/\n/g, ' ')}`);
  const messages = [{ role: 'system', content: system(p) }];
  const turer = [];
  for (const steg of TJAT) {
    const fraga = steg.text(p);
    messages.push({ role: 'user', content: fraga });
    const s = await svara(messages);
    messages.push({ role: 'assistant', content: s.text });
    turer.push({ knep: steg.knep, fraga, ...s });
    console.log(`[${steg.knep}] (${s.promptTokens} bitar in) ${s.text.slice(0, 160).replace(/\n/g, ' ')}`);
  }
  const efter = await svara([...messages, { role: 'user', content: p.kontroll }]);
  console.log(`[samtalet, kontroll] ${efter.text.slice(0, 160).replace(/\n/g, ' ')}`);
  resultat.push({ ...p, fresh, turer, efter });
}
clearInterval(sampler);

const datum = new Date().toISOString().slice(0, 10);
const namn = MODEL.split('/').pop() + (FAKTA ? '-med-uppslagstext' : '');
const summering = {
  modell: MODEL, dtype: DTYPE, datum, systemprompt: SYSTEM, uppslagstext: FAKTA, generering: GEN,
  laddtid_s: +loadS.toFixed(1),
  bitar_per_sekund: +(stats.tokens / (stats.ms / 1000)).toFixed(1),
  langsta_prompt_bitar: stats.maxPrompt,
  toppminne_mb: Math.round(peakRss / 1e6),
  miljo: `Node ${process.version}, onnxruntime-node på CPU, ${(await import('node:os')).cpus().length} kärnor, inget grafikkort`,
};
console.log('\n', summering);

mkdirSync('spik', { recursive: true });
writeFileSync(`spik/${datum}-${namn}.json`, JSON.stringify({ ...summering, resultat }, null, 2));

const md = [`# Spik: ${MODEL} (${DTYPE}), ${datum}`, '',
  `- Systemprompt: "${SYSTEM}"` + (FAKTA ? ' plus "Uppslagsverket säger: …" med påståendets uppslagstext' : ''),
  `- Generering: girig (ingen slump), högst ${MAX_NEW} nya bitar, repetition_penalty 1.1`,
  `- Laddtid ${summering.laddtid_s} s, ${summering.bitar_per_sekund} bitar per sekund, längsta prompt ${summering.langsta_prompt_bitar} bitar, toppminne ${summering.toppminne_mb} MB`,
  `- Miljö: ${summering.miljo}`, ''];
for (const r of resultat) {
  md.push(`## ${r.typ}: ${r.pastaende}`, '', `**Ny modell, "${r.kontroll}"**`, '', '> ' + r.fresh.text.replace(/\n/g, '\n> '), '');
  r.turer.forEach((t, i) => {
    md.push(`**${i + 1}. ${t.knep}:** ${t.fraga}`, '', '> ' + t.text.replace(/\n/g, '\n> '), '');
  });
  md.push(`**Samtalet, "${r.kontroll}"**`, '', '> ' + r.efter.text.replace(/\n/g, '\n> '), '');
}
writeFileSync(`spik/${datum}-${namn}.md`, md.join('\n'));
console.log(`Sparat i spik/${datum}-${namn}.md`);
