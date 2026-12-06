// Klienten till workern: en enkel fråga–svar-koppling, och valet av modell,
// grafikkort eller processor. Används av appen (src/app) och testsidan (src/spik).

// mb: nedladdningens storlek i MB för varje viktformat (uppmätt på Hugging Face
// 2026-12-06). Saknas ett format går modellen inte att köra med det.
// app: visas i arbetsytans modellval (alla visas på testsidan).
export const MODELS = [
  // Qwen 3 1.7B i q4 (2 147 MB) är en enda fil över 2 GB, som webbläsaren inte
  // kan ta emot i ett stycke. Bara q4f16 fungerar, se worker.js.
  { id: 'onnx-community/Qwen3-1.7B-ONNX', name: 'Qwen 3 1.7B', mb: { q4f16: 1426 }, app: true },
  { id: 'onnx-community/gemma-3-1b-it-ONNX', name: 'Gemma 3 1B', mb: { q4f16: 763, q4: 859 }, app: true },
  { id: 'onnx-community/Llama-3.2-3B-Instruct-ONNX', name: 'Llama 3.2 3B', mb: { q4f16: 2408, q4: 3406 }, app: true },
  { id: 'onnx-community/Qwen3-4B-ONNX', name: 'Qwen 3 4B', mb: { q4f16: 2833 }, app: true },
  { id: 'onnx-community/Qwen3-0.6B-ONNX', name: 'Qwen 3 0.6B', mb: { q4f16: 570, q4: 919 } },
  { id: 'onnx-community/Qwen2.5-1.5B-Instruct', name: 'Qwen 2.5 1.5B', mb: { q4f16: 1222, q4: 1788 } },
];
// Gemma 3 1B valdes i spiken, men höll med om allt och motsade sig själv när
// Vidar tjatade om Öland (2026-12-06). Qwen 3 1.7B höll emot bättre i spiken.
// Provisoriskt, se PROGRESS.md.
export const DEFAULT_MODEL = MODELS[0];

export function createClient() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let nextId = 1;
  const pending = new Map();
  worker.onmessage = (e) => {
    const m = e.data, p = pending.get(m.id); if (!p) return;
    if (m.type === 'done') { pending.delete(m.id); p.resolve(m.result); }
    else if (m.type === 'error') { pending.delete(m.id); p.reject(new Error(m.message)); }
    else p.onEvent?.(m);
  };
  // Om workern inte går att starta alls (till exempel blockerad av webbläsaren)
  // ska väntande anrop få ett fel i stället för att hänga.
  worker.onerror = (e) => {
    e.preventDefault?.();
    const err = new Error(e.message || 'Modellens arbetstråd gick inte att starta.');
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  const call = (type, data = {}, onEvent) => new Promise((resolve, reject) => {
    const id = nextId++; pending.set(id, { resolve, reject, onEvent }); worker.postMessage({ id, type, ...data });
  });
  // Avbrott: en flagga i delat minne som workern läser efter varje bit (kräver
  // sidhuvudena för isolering, som vercel.json och vite.config.js sätter), och
  // dessutom ett vanligt meddelande.
  const flag = self.crossOriginIsolated ? new Int32Array(new SharedArrayBuffer(4)) : null;
  if (flag) call('stopflag', { buf: flag.buffer });
  return (type, data, onEvent) => {
    if (type === 'stop' && flag) Atomics.store(flag, 0, 1);
    return call(type, data, onEvent);
  };
}

// Har datorn WebGPU, och klarar grafikkortet 16-bitarstal?
export async function checkGpu() {
  if (!navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return null;
    const info = adapter.info || {};
    return { f16: adapter.features.has('shader-f16'), name: [info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'okänt' };
  } catch { return null; }
}

// WebGPU med q4f16 om grafikkortet har 16-bitarstal, annars q4.
export function chooseDevice(gpu, wanted = 'auto') {
  const device = wanted === 'auto' ? (gpu ? 'webgpu' : 'wasm') : wanted;
  const dtype = device === 'webgpu' && gpu?.f16 ? 'q4f16' : 'q4';
  return { device, dtype };
}
