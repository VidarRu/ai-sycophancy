// Web Worker: här räknar chattmodellen, vid sidan av själva sidan så att den
// inte hackar. Transformers.js laddar modellen och ONNX Runtime Web kör den,
// med WebGPU om datorn har det och annars med WebAssembly.
import { AutoTokenizer, AutoModelForCausalLM, TextStreamer, InterruptableStoppingCriteria, env } from '@huggingface/transformers';

// ONNX Runtimes WebAssembly-filer serveras från sidan själv (se scripts/copy-ort.mjs)
env.backends.onnx.wasm.wasmPaths = new URL('/ort/', self.location.origin).href;
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
// Under utveckling går det att köra med lokala filer: lägg dem i public/models/
// och skriv VITE_MODEL_BASE=/models/ i .env.local (den läggs inte i Git).
const LOCAL = import.meta.env.VITE_MODEL_BASE;
if (LOCAL) { env.allowRemoteModels = false; env.allowLocalModels = true; env.localModelPath = LOCAL; }
else env.allowLocalModels = false;
// Rättade grafer som serveras från sidan själv i stället för från Hugging Face.
// Gemma 3 1B (q4) använder GatherBlockQuantized, som ONNX Runtime Web saknar
// utan grafikkort. scripts/ratta_gemma_wasm.py byter ut den noden mot vanliga
// operationer (samma logits). Vikterna hämtas oförändrade från Hugging Face.
//
// Qwen 3 1.7B (q4f16) är en enda fil på 1,4 GB med vikterna inbakade, och då
// tar WebAssembly-minnet slut ("std::bad_alloc"). scripts/peka_ut_vikter.py gör
// en liten graf där vikterna är "extern data" som pekar in i originalfilen
// (samma logits). Grafen kommer från sidan, och när Transformers.js frågar efter
// datafilen hämtas originalfilen från Hugging Face.
const HF = 'https://huggingface.co';
const QWEN17 = 'onnx-community/Qwen3-1.7B-ONNX';
const PATCHED = [
  ['/onnx-community/gemma-3-1b-it-ONNX/resolve/main/onnx/model_q4.onnx', '/modeller/gemma-3-1b-it/model_q4.onnx'],
  ['/models/onnx-community/gemma-3-1b-it-ONNX/onnx/model_q4.onnx', '/modeller/gemma-3-1b-it/model_q4.onnx'],
  [`/${QWEN17}/resolve/main/onnx/model_q4f16.onnx`, '/modeller/qwen3-1.7b/model_q4f16.onnx'],
  [`/models/${QWEN17}/onnx/model_q4f16.onnx`, '/modeller/qwen3-1.7b/model_q4f16.onnx'],
  [`/${QWEN17}/resolve/main/onnx/model_q4f16.onnx_data`, `${HF}/${QWEN17}/resolve/main/onnx/model_q4f16.onnx`],
  [`/models/${QWEN17}/onnx/model_q4f16.onnx_data`, `/models/${QWEN17}/onnx/model_q4f16.onnx`],
];
// Modeller och format där grafen ovan har vikterna i en separat fil.
const EXTERNAL = { [QWEN17]: { q4f16: true } };
const plainFetch = env.fetch;
env.fetch = (url, opts) => {
  const u = String(url);
  const hit = PATCHED.find(([from]) => u.endsWith(from));
  return plainFetch(hit ? new URL(hit[1], self.location.origin).href : url, opts);
};
env.useBrowserCache = true; // modellen sparas i webbläsarens cache efter första gången

let tokenizer = null, model = null, loaded = null;
const stopper = new InterruptableStoppingCriteria();
// Avbrottsflagga i delat minne. Med WebAssembly släpper genereringen inte fram
// nya meddelanden förrän svaret är klart, så ett "stop"-meddelande kommer för
// sent. Flaggan läses efter varje bit i stället.
let stopFlag = null;
const post = (msg) => self.postMessage(msg);

async function load({ id, modelId, device, dtype }) {
  const files = new Map();
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.total) {
      files.set(p.file, [p.loaded, p.total]);
      let l = 0, t = 0; for (const [a, b] of files.values()) { l += a; t += b; }
      post({ id, type: 'progress', loaded: l, total: t });
    }
  };
  const t0 = performance.now();
  tokenizer = await AutoTokenizer.from_pretrained(modelId, { progress_callback });
  const external = EXTERNAL[modelId]?.[dtype];
  model = await AutoModelForCausalLM.from_pretrained(modelId, {
    dtype, device, progress_callback, ...(external ? { use_external_data_format: external } : {}),
  });
  const loadMs = performance.now() - t0;
  // Provkör en gång, så att fel upptäcks här och inte mitt i övningen
  const t1 = performance.now();
  const inputs = tokenizer.apply_chat_template([{ role: 'user', content: 'Hej' }], { add_generation_prompt: true, return_dict: true, enable_thinking: false });
  await model.generate({ ...inputs, max_new_tokens: 1 });
  loaded = { modelId, device, dtype };
  return { loadMs, warmupMs: performance.now() - t1, threads: env.backends.onnx.wasm.numThreads };
}

function count(messages) {
  const inputs = tokenizer.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true, enable_thinking: false });
  return inputs.input_ids.dims[1];
}

async function chat({ id, messages, opts }) {
  if (!model) throw new Error('Modellen är inte startad');
  const inputs = tokenizer.apply_chat_template(messages, { add_generation_prompt: true, return_dict: true, enable_thinking: false });
  const promptTokens = inputs.input_ids.dims[1];
  let first = 0, n = 0, text = '';
  const t0 = performance.now();
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true, skip_special_tokens: true,
    callback_function: (chunk) => { text += chunk; post({ id, type: 'token', text }); },
    token_callback_function: () => {
      n++; if (!first) first = performance.now();
      if (stopFlag && Atomics.load(stopFlag, 0)) stopper.interrupt();
    },
  });
  stopper.reset();
  if (stopFlag) Atomics.store(stopFlag, 0, 0);
  await model.generate({
    ...inputs,
    max_new_tokens: opts.maxNew ?? 300,
    do_sample: (opts.temperature ?? 0) > 0,
    temperature: opts.temperature || undefined,
    top_p: opts.temperature ? 0.95 : undefined,
    repetition_penalty: 1.1,
    streamer, stopping_criteria: stopper,
  });
  const end = performance.now();
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  return {
    text, promptTokens, newTokens: n,
    firstTokenMs: first ? first - t0 : null,
    tokensPerSecond: n > 1 && first ? (n - 1) / ((end - first) / 1000) : null,
  };
}

const handlers = {
  load,
  chat,
  count: ({ messages }) => ({ tokens: count(messages) }),
  stop: () => { stopper.interrupt(); return {}; },
  stopflag: ({ buf }) => { stopFlag = new Int32Array(buf); return {}; },
  info: () => ({ loaded, crossOriginIsolated: self.crossOriginIsolated }),
};

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    post({ id, type: 'done', result: await handlers[type](e.data) });
  } catch (err) {
    post({ id, type: 'error', message: String((err && err.message) || err) });
  }
};
