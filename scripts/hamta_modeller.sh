#!/usr/bin/env bash
# Hämtar modellfilerna till .cache/hf/ med curl, för spiken i Node.
# (Node's fetch går inte alltid genom proxyn i byggmiljön.)
#   bash scripts/hamta_modeller.sh onnx-community/gemma-3-1b-it-ONNX q4
set -euo pipefail
MODEL="$1"; DTYPE="${2:-q4}"
DIR=".cache/hf/$MODEL"
BASE="https://huggingface.co/$MODEL/resolve/main"
mkdir -p "$DIR/onnx"
for f in config.json generation_config.json tokenizer.json tokenizer_config.json special_tokens_map.json chat_template.jinja; do
  curl -sfL "$BASE/$f" -o "$DIR/$f" || rm -f "$DIR/$f"
done
for f in "onnx/model_$DTYPE.onnx" "onnx/model_$DTYPE.onnx_data"; do
  [ -s "$DIR/$f" ] && continue
  curl -sfL "$BASE/$f" -o "$DIR/$f.part" && mv "$DIR/$f.part" "$DIR/$f" || rm -f "$DIR/$f.part"
done
ls -la "$DIR" "$DIR/onnx"
