"""Rättar Gemma 3 1B (q4) så att den går att köra med WebAssembly i webbläsaren.

Grafen i onnx-community/gemma-3-1b-it-ONNX använder operationen
GatherBlockQuantized (com.microsoft) för ordtabellen. ONNX Runtime Web saknar
den utan grafikkort ("Could not find an implementation for
GatherBlockQuantized"). Skriptet byter ut just den noden mot vanliga operationer
som gör samma sak: hämta raden för varje bit, packa upp två 4-bitarstal per byte,
dra av nollpunkten och multiplicera med skalfaktorn för varje block om 32.

Bara grafen ändras (cirka 350 kB). Vikterna är desamma och hämtas oförändrade
från Hugging Face, eftersom grafen fortfarande pekar på model_q4.onnx_data.

    python3 scripts/ratta_gemma_wasm.py
    python3 scripts/ratta_gemma_wasm.py --kontrollera   # kräver onnxruntime

Resultat: public/modeller/gemma-3-1b-it/model_q4.onnx
"""
import sys, os, shutil
import numpy as np
import onnx
from onnx import helper, numpy_helper, TensorProto

SRC_DIR = '.cache/hf/onnx-community/gemma-3-1b-it-ONNX/onnx'
SRC = f'{SRC_DIR}/model_q4.onnx'
OUT = 'public/modeller/gemma-3-1b-it/model_q4.onnx'

m = onnx.load(SRC, load_external_data=False)
g = m.graph
idx, node = next((i, n) for i, n in enumerate(g.node) if n.op_type == 'GatherBlockQuantized')
attrs = {a.name: helper.get_attribute_value(a) for a in node.attribute}
assert attrs == {'bits': 4, 'block_size': 32, 'gather_axis': 0, 'quantize_axis': 1}, attrs
quant, ids, scales, zp = node.input
out = node.output[0]
dims = {i.name: list(i.dims) for i in g.initializer}
V, packed = dims[quant]
blocks = dims[scales][1]
hidden = packed * 2
assert blocks * 32 == hidden and dims[zp] == [V, (blocks + 1) // 2], (dims[quant], dims[scales], dims[zp])

p = '/model/embed_tokens/unpack/'
def c(name, arr):
    g.initializer.append(numpy_helper.from_array(np.array(arr), p + name))
    return p + name
SIXTEEN = c('sixteen', np.int32(16))
LAST = c('last_axis', np.array([-1], dtype=np.int64))
SHAPE_Q = c('shape_q', np.array([0, 0, blocks, 32], dtype=np.int64))
SHAPE_Z = c('shape_z', np.array([0, 0, blocks + (blocks % 2), 1], dtype=np.int64))
SHAPE_OUT = c('shape_out', np.array([0, 0, hidden], dtype=np.int64))
Z_START, Z_END, Z_AXIS = c('z_start', np.array([0], dtype=np.int64)), c('z_end', np.array([blocks], dtype=np.int64)), c('z_axis', np.array([2], dtype=np.int64))

def unpack(src, tag):
    """uint8 med två 4-bitarstal per byte -> int32 [..., n, 2], låga biten först."""
    nodes = [
        helper.make_node('Cast', [src], [p + tag + '_i32'], to=TensorProto.INT32),
        helper.make_node('Div', [p + tag + '_i32', SIXTEEN], [p + tag + '_hi']),
        helper.make_node('Mul', [p + tag + '_hi', SIXTEEN], [p + tag + '_hi16']),
        helper.make_node('Sub', [p + tag + '_i32', p + tag + '_hi16'], [p + tag + '_lo']),
        helper.make_node('Unsqueeze', [p + tag + '_lo', LAST], [p + tag + '_lo_u']),
        helper.make_node('Unsqueeze', [p + tag + '_hi', LAST], [p + tag + '_hi_u']),
        helper.make_node('Concat', [p + tag + '_lo_u', p + tag + '_hi_u'], [p + tag + '_pair'], axis=-1),
    ]
    return nodes, p + tag + '_pair'

new = [helper.make_node('Gather', [quant, ids], [p + 'q_u8'], axis=0),
       helper.make_node('Gather', [zp, ids], [p + 'z_u8'], axis=0),
       helper.make_node('Gather', [scales, ids], [p + 's'], axis=0)]
nq, q_pair = unpack(p + 'q_u8', 'q')
nz, z_pair = unpack(p + 'z_u8', 'z')
new += nq + nz + [
    helper.make_node('Reshape', [q_pair, SHAPE_Q], [p + 'q_blocks']),                 # [B,S,blocks,32]
    helper.make_node('Reshape', [z_pair, SHAPE_Z], [p + 'z_all']),                    # [B,S,blocks(+1),1]
    helper.make_node('Slice', [p + 'z_all', Z_START, Z_END, Z_AXIS], [p + 'z_blocks']),
    helper.make_node('Sub', [p + 'q_blocks', p + 'z_blocks'], [p + 'centered']),
    helper.make_node('Cast', [p + 'centered'], [p + 'centered_f'], to=TensorProto.FLOAT),
    helper.make_node('Unsqueeze', [p + 's', LAST], [p + 's_u']),                      # [B,S,blocks,1]
    helper.make_node('Mul', [p + 'centered_f', p + 's_u'], [p + 'deq']),
    helper.make_node('Reshape', [p + 'deq', SHAPE_OUT], [out]),                       # [B,S,hidden]
]
del g.node[idx]
for k, n in enumerate(new):
    g.node.insert(idx + k, n)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
onnx.save(m, OUT)   # vikterna ligger kvar som extern data i model_q4.onnx_data
print(f'Sparat {OUT} ({os.path.getsize(OUT) / 1e3:.0f} kB). Ersatte {node.name} med {len(new)} noder.')

if '--kontrollera' in sys.argv:
    # Jämför med originalet i ONNX Runtime, som har GatherBlockQuantized på processorn.
    import onnxruntime as ort
    tmp = f'{SRC_DIR}/model_q4_rattad_prov.onnx'
    shutil.copy(OUT, tmp)
    try:
        def run(path, feeds):
            s = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
            names = [o.name for o in s.get_outputs()]
            return dict(zip(names, s.run(None, feeds))), s
        s0 = ort.InferenceSession(SRC, providers=['CPUExecutionProvider'])
        feeds = {}
        rng = np.random.default_rng(0)
        B, S = 1, 12
        for i in s0.get_inputs():
            shape = [B if d in ('batch_size',) else (S if 'sequence' in str(d) or d == 'total_sequence_length' else (0 if 'past' in str(d) else d)) for d in i.shape]
            if i.name == 'input_ids':
                feeds[i.name] = rng.integers(0, V, size=(B, S), dtype=np.int64)
            elif i.name == 'attention_mask':
                feeds[i.name] = np.ones((B, S), dtype=np.int64)
            elif i.name == 'position_ids':
                feeds[i.name] = np.arange(S, dtype=np.int64)[None]
            else:
                shape = [x if isinstance(x, int) else 0 for x in shape]
                feeds[i.name] = np.zeros(shape, dtype=np.float32)
        a, _ = run(SRC, feeds)
        b, _ = run(tmp, feeds)
        la, lb = a['logits'], b['logits']
        print(f"Största skillnad i logits: {np.abs(la - lb).max():.3g}. Samma toppval i {np.mean(la.argmax(-1) == lb.argmax(-1)) * 100:.0f} % av positionerna.")
    finally:
        os.remove(tmp)
