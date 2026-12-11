Cópia do rawler 0.8.0 (LGPL-2.1) com uma única mudança: `std::time::Instant` trocado por
`web_time::Instant`, porque `Instant::now()` aborta em WebAssembly (wasm32-unknown-unknown).
No nativo, `web_time::Instant` é o próprio `std::time::Instant`.
Pastas tests, benches e data/testdata removidas (só servem para os testes do próprio rawler).
