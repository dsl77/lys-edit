# LYS EDIT

Suíte profissional de seleção, edição e entrega de fotos. Esta é a **versão 0.1**: o núcleo do produto rodando no navegador, já organizado para virar o app desktop (Tauri + núcleo Rust) descrito na especificação.

## O que já funciona

| Área | Recursos |
| --- | --- |
| Importar | Arrastar arquivos ou pastas; JPEG, PNG, WebP, AVIF; verificação de integridade por SHA-256 ao gravar; duplicatas ignoradas; tudo processado localmente |
| Selecionar | Grade com tamanho ajustável, lupa, estrelas, escolher/rejeitar, seleção múltipla, filtros; análise automática de nitidez (por região, sem punir o bokeh) e exposição; agrupamento de rajadas e duplicatas com a melhor foto de cada grupo; "Aceitar sugestões da IA" com desfazer |
| Editar | Renderização em GPU (WebGL2), não destrutiva; balanço de branco, exposição, contraste, altas luzes, sombras, brancos, pretos, vibração, saturação, nitidez, HSL de 8 faixas, separação de tons, vinheta; suavização de pele restrita à máscara de pele (com visualização da máscara); histograma RGB; histórico ilimitado com desfazer/refazer; versões nomeadas; presets; copiar/colar e sincronizar ajustes por grupo |
| Lote | Aplicar preset a um conjunto; exportação em fila com pausa, cancelamento, tempo estimado, relatório de falhas; JPEG, PNG ou WebP; redimensionamento; nomes por modelo (`{nome}`, `{seq}`, `{data}`, `{estrelas}`); marca d'água; grava direto numa pasta (Chrome/Edge) ou em ZIPs de 100 fotos |
| Interface | Escura, estilo glass, com fundo neutro 18% atrás da foto; modos Simples, Avançado e Técnico; opção "Reduzir transparência"; navegação completa por teclado |

## Como usar sem instalar nada

Abra `LYS-EDIT.html` (gerado por `npm run build:arquivo`) no Chrome ou no Edge. O catálogo fica salvo no próprio navegador.

## Desenvolvimento

```bash
npm install
npm run dev            # servidor de desenvolvimento
npm test               # testes unitários do núcleo
npm run build          # build web (pasta dist)
npm run build:arquivo  # um único HTML que abre com clique duplo (pasta dist-single)
```

## Estrutura

```
src/core/      núcleo sem interface: tipos, ajustes, análise, renderizador WebGL, catálogo, histórico, exportação
src/ui/        telas: Importar, Selecionar, Editar, Lote
src/App.tsx    casca da aplicação e estado do catálogo
```

O núcleo (`src/core`) não depende de React, para poder ser trocado pelo núcleo Rust/wgpu no desktop sem mexer nas telas.

## Próximas etapas

1. Casca desktop com Tauri 2 e núcleo Rust: leitura de RAW (LibRaw), 16 bits, gerenciamento de cor (OpenColorIO).
2. IA local com ONNX Runtime: olhos fechados e expressão no culling; retoque de pele em camadas, olheiras, imperfeições, olhos; recorte de fundo.
3. Tethering Canon e Sony.
4. Galeria web com marca própria, senha, validade e favoritas do cliente (exige backend e conta).
5. Idiomas inglês e espanhol.
