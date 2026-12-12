#!/usr/bin/env bash
# Compila a rede de identificação de rostos para WebAssembly com SIMD (sem wasm-bindgen:
# a interface é de poucas funções em C). Saída: src/core/ia/faceid.wasm.gz
set -euo pipefail
cd "$(dirname "$0")"
RUSTFLAGS="-C target-feature=+simd128" cargo build --release --target wasm32-unknown-unknown
WASM=target/wasm32-unknown-unknown/release/norva_faceid.wasm
WASM_OPT=../node_modules/.bin/wasm-opt
if [ -x "$WASM_OPT" ]; then
  "$WASM_OPT" -O3 --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --strip-debug --strip-producers "$WASM" -o "$WASM"
fi
gzip -9 -n -c "$WASM" > ../src/core/ia/faceid.wasm.gz
ls -l ../src/core/ia/faceid.wasm.gz
