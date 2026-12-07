"""
Export the computer opponent's neural networks from wildbg (https://github.com/carsten-wenderdel/wildbg,
MIT/Apache-2.0) into the compact files the app loads: public/ai/contact.f16 and public/ai/race.f16.

Each wildbg net is four fully connected layers (inputs -> 300 -> 250 -> 200 -> 6) ending in a softmax
over the six results (win / gammon / backgammon, for and against). This writes each layer's weights
(row-major, [out][in]) then its biases, layer after layer, as little-endian float16 numbers.
src/bot/engine.js reads them back in that order.

Usage (needs `pip install onnx numpy`):
  git clone https://github.com/carsten-wenderdel/wildbg && git -C wildbg checkout origin/nets -- neural-nets
  python3 scripts/wildbg-weights.py wildbg/neural-nets
The strong nets live on wildbg's `nets` branch; the ones on `main` are small demo nets.
"""

import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper

LAYERS = ['hidden1', 'hidden2', 'hidden3', 'output']
INPUTS = {'contact': 202, 'race': 186}  # must match src/bot/engine.js

src = Path(sys.argv[1] if len(sys.argv) > 1 else 'neural-nets')
out = Path(__file__).resolve().parent.parent / 'public' / 'ai'
out.mkdir(parents=True, exist_ok=True)

for name, n_in in INPUTS.items():
    model = onnx.load(src / f'{name}.onnx')
    arrays = {t.name: numpy_helper.to_array(t) for t in model.graph.initializer}
    parts = []
    prev = n_in
    for layer in LAYERS:
        w = arrays[f'base_model.{layer}.weight']
        b = arrays[f'base_model.{layer}.bias']
        assert w.shape[1] == prev, f'{name}.{layer}: expected {prev} inputs, got {w.shape}'
        prev = w.shape[0]
        parts += [w.astype('<f4').ravel(), b.astype('<f4').ravel()]
    assert prev == 6
    data = np.concatenate(parts).astype('<f2')
    data.tofile(out / f'{name}.f16')
    print(f'{name}: {data.size} weights -> {out / f"{name}.f16"}')
