#!/usr/bin/env bash
# Compila o núcleo Rust para WebAssembly e gera a ligação JavaScript em src/core/wasm.
set -euo pipefail
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown --features wasm
wasm-bindgen --target web --out-dir ../src/core/wasm --out-name lys_core target/wasm32-unknown-unknown/release/lys_core.wasm
# O endereço do .wasm é passado pela aplicação; remove a referência padrão para o
# empacotador não embutir o binário uma segunda vez dentro do worker.
sed -i "s|module_or_path = new URL('lys_core_bg.wasm', import.meta.url);|throw new Error('informe o endereço do .wasm');|" ../src/core/wasm/lys_core.js
# Otimiza tamanho e remove nomes de depuração (o binaryen vem pelo npm).
WASM_OPT=../node_modules/.bin/wasm-opt
if [ -x "$WASM_OPT" ]; then
  "$WASM_OPT" -Os --strip-debug --strip-producers --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --enable-reference-types --enable-multivalue ../src/core/wasm/lys_core_bg.wasm -o ../src/core/wasm/lys_core_bg.wasm
fi
