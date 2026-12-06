"""Gör en liten modellgraf som pekar ut vikterna inne i originalfilen.

Qwen 3 1.7B (q4f16) finns på Hugging Face som en enda fil på 1,4 GB, där
vikterna ligger inbakade i grafen. ONNX Runtime Web kopierar då hela filen in i
WebAssembly-minnet och packar upp den där, och slår i taket på 4 GB:
"Can't create a session ... std::bad_alloc" (Vidars dator och Chromium här,
2026-12-06). Med vikterna i en separat fil, som hos Gemma, går det.

Tricket: i en ONNX-fil ligger varje vikts bytes i ett sammanhängande stycke
(fältet raw_data). Skriptet letar upp var varje stor vikt ligger i
originalfilen och gör en ny graf där vikten i stället är "extern data" med
plats = originalfilen, start och längd. Grafen blir några hundra kB och läggs
på sidan. Workern hämtar sedan originalfilen från Hugging Face som om den vore
datafilen. Inga vikter läggs i Git, och inget nytt behöver laddas upp.

    python3 scripts/peka_ut_vikter.py .cache/hf/onnx-community/Qwen3-1.7B-ONNX/onnx/model_q4f16.onnx \\
        public/modeller/qwen3-1.7b/model_q4f16.onnx --kontrollera
"""
import argparse
import mmap
import os
import sys

import numpy as np
import onnx
from onnx import TensorProto

MIN_BYTES = 1024  # mindre vikter får ligga kvar i grafen
DATA_NAME = "model_q4f16.onnx_data"  # det namn Transformers.js frågar efter


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("original")
    ap.add_argument("ut")
    ap.add_argument("--data-namn", default=DATA_NAME)
    ap.add_argument("--kontrollera", action="store_true")
    a = ap.parse_args()

    model = onnx.load(a.original, load_external_data=False)
    f = open(a.original, "rb")
    buf = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)

    pos, flyttade, kvar, nbytes = 0, 0, 0, 0
    for t in model.graph.initializer:
        raw = t.raw_data
        if len(raw) < MIN_BYTES:
            kvar += 1
            continue
        # Vikterna ligger i samma ordning i filen som i grafen: sök framåt först.
        off = buf.find(raw, pos)
        if off < 0:
            off = buf.find(raw)
        if off < 0:
            sys.exit(f"Hittade inte {t.name} i originalfilen")
        pos = off + len(raw)
        t.ClearField("raw_data")
        t.data_location = TensorProto.EXTERNAL
        del t.external_data[:]
        for k, v in (("location", a.data_namn), ("offset", str(off)), ("length", str(len(raw)))):
            e = t.external_data.add()
            e.key, e.value = k, v
        flyttade += 1
        nbytes += len(raw)

    os.makedirs(os.path.dirname(a.ut), exist_ok=True)
    with open(a.ut, "wb") as o:
        o.write(model.SerializeToString())
    print(f"{flyttade} vikter pekar ut i originalfilen ({nbytes / 1e6:.0f} MB), {kvar} små ligger kvar.")
    print(f"Graf: {a.ut}, {os.path.getsize(a.ut) / 1e3:.0f} kB")

    if a.kontrollera:
        kontrollera(a.original, a.ut, a.data_namn)


def kontrollera(original, ut, data_namn):
    """Kör båda graferna i ONNX Runtime med samma indata och jämför utdata."""
    import tempfile
    import onnxruntime as ort

    import shutil
    # ONNX Runtime kräver att datafilen ligger i grafens mapp (efter symlänkar),
    # så kontrollen görs i originalets mapp.
    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(original))) as d:
        shutil.copy(ut, os.path.join(d, "graf.onnx"))
        os.link(original, os.path.join(d, data_namn))  # hård länk, ingen kopia
        nya = ort.InferenceSession(os.path.join(d, "graf.onnx"), providers=["CPUExecutionProvider"])
        gamla = ort.InferenceSession(original, providers=["CPUExecutionProvider"])
        feeds = {}
        n = 6
        for i in gamla.get_inputs():
            typ = np.float16 if "float16" in i.type else np.float32 if "float" in i.type else np.int64
            dims = []
            for dim in i.shape:
                if isinstance(dim, int):
                    dims.append(dim)
                elif "past" in i.name and "sequence" in str(dim):
                    dims.append(0)
                elif "batch" in str(dim):
                    dims.append(1)
                else:
                    dims.append(n)
            if i.name == "input_ids":
                feeds[i.name] = np.array([[9707, 11, 1246, 525, 498, 30]], dtype=np.int64)
            elif i.name == "attention_mask":
                feeds[i.name] = np.ones((1, n), dtype=np.int64)
            elif i.name == "position_ids":
                feeds[i.name] = np.arange(n, dtype=np.int64)[None]
            else:
                feeds[i.name] = np.zeros(dims, dtype=typ)
        a = gamla.run(["logits"], feeds)[0].astype(np.float32)
        b = nya.run(["logits"], feeds)[0].astype(np.float32)
        print(f"Kontroll: största skillnad i logits {np.abs(a - b).max()}, "
              f"samma toppord {np.mean(a.argmax(-1) == b.argmax(-1)) * 100:.0f} %")


if __name__ == "__main__":
    main()
