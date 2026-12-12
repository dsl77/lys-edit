# NORVA Pro

Suíte profissional de seleção, edição e entrega de fotos. Esta é a **versão 0.25**: o mesmo app roda no navegador (um único arquivo HTML) e como app desktop (Tauri 2). A leitura de RAW vem de um núcleo próprio em Rust, que roda nativo no desktop e em WebAssembly no navegador. A IA de rostos (detector e 478 pontos faciais, MediaPipe Face Landmarker, Apache 2.0) roda na própria máquina, sem enviar fotos para fora. O reconhecimento de pessoas usa a rede SFace (MobileFaceNet, OpenCV Zoo, Apache 2.0) num motor próprio em Rust/WebAssembly com SIMD.

## O que já funciona

| Área | Recursos |
| --- | --- |
| Importar | Arrastar arquivos ou pastas; RAW (Canon, Nikon, Sony, Fujifilm, Panasonic, Olympus, Pentax, Leica, Hasselblad, Phase One, DNG e outros), JPEG, PNG, WebP, AVIF; metadados da câmera (modelo, lente, ISO, velocidade, abertura); verificação de integridade por SHA-256 ao gravar; duplicatas ignoradas; tudo processado localmente |
| Selecionar | Grade com tamanho ajustável, lupa, estrelas, escolher/rejeitar, seleção múltipla, filtros; análise automática de nitidez (por região, sem punir o bokeh) e exposição; agrupamento de rajadas e duplicatas com a melhor foto de cada grupo; IA de rostos: olhos fechados, foco no rosto (anula "desfocada" quando só o fundo está desfocado), sorriso, caixas dos rostos na lupa, filtro "Olhos fechados"; "Aceitar sugestões da IA" com desfazer; "Analisar rostos" para fotos antigas |
| Tethering | App desktop: câmera Canon EOS ou Sony ligada pelo cabo USB manda cada foto para a pasta escolhida assim que é feita, e a foto entra sozinha no catálogo (opção de mostrar cada foto nova na hora); botão Disparar no painel e no topo (com o modelo e a contagem de fotos); opção "Só no computador". Protocolo PTP próprio em Rust (tether-rs): Canon pelos eventos EOS, Sony pelo controle remoto do PC; no Windows usa o driver padrão do sistema (WPD), sem instalar nada; no Mac e no Linux, USB direto. Consultas curtas a cada 0,3 a 0,4 s só enquanto conectada |
| Pessoas | Reconhecimento de pessoas na própria máquina para separar as fotos por convidado: "Encontrar pessoas" analisa os rostos em segundo plano (cerca de 60 ms por rosto, dá para parar e continuar), agrupa quem é a mesma pessoa (nunca dois rostos da mesma foto) e mostra cada pessoa com foto de rosto e número de fotos; dar nome guarda a pessoa e as próximas fotos dela entram sozinhas; juntar dois grupos, "Não é esta pessoa" para corrigir enganos, agrupamento solto/normal/rigoroso, esconder quem aparece numa foto só; "Selecionar estas fotos" e "Galeria desta pessoa" (abre o Lote só com as fotos dela, inclusive pelo novo grupo "De uma pessoa") |
| Editar | Perfis de câmera DCP nas fotos RAW (matrizes com interpolação por temperatura de cor, tabelas HueSatMap e LookTable, curva de tom do perfil, conforme a especificação DNG; perfil por foto, sincronizável); prova de impressão na tela (S): com o perfil ICC do laboratório ou gráfica (CMYK, RGB ou cinza; tabelas v2 e v4, conferido contra o LittleCMS), intenção perceptual ou colorimétrica relativa, simulação do papel e aviso de cores fora do papel; sem perfil, simulação aproximada de 4 papéis; renderização em GPU (WebGL2), não destrutiva; RAW revelado em ponto flutuante de 16 bits (half float); balanço de branco, exposição, contraste, altas luzes, sombras, brancos, pretos, vibração, saturação, nitidez, HSL de 8 faixas, separação de tons, vinheta; botão Automático (exposição pela pele do rosto, balanço de branco conservador, recuperação de luzes e sombras); retoque guiado pela IA de rostos: suavização de pele só no rosto e no corpo, preservando olhos, sobrancelhas e lábios, realce dos olhos, clareamento dos dentes, suavização de olheiras, remoção de imperfeições e desfoque e troca de fundo (cor lisa, fundo de estúdio em degradê ou imagem sua, com borda do recorte ajustável) com recorte de pessoa por IA (com visualização das máscaras); escopos (histograma RGB, forma de onda, parade RGB e vetorscópio com linha de pele) e aviso de recorte na foto (tecla J); pincel de manchas (corrigir ou clonar, até 32 pontos, origem escolhida automaticamente, tecla H); ajustes locais (até 4 por foto: gradiente, radial e pincel com borracha, cada um com exposição, contraste, temperatura, tint, saturação e nitidez, máscara visível e inversão); histórico ilimitado com desfazer/refazer; versões nomeadas; presets; copiar/colar e sincronizar ajustes por grupo |
| Lote | Tela em etapas: à esquerda, quais fotos entram (com contagem e prévia); à direita, cartões para Edição automática, Aplicar preset, Exportar arquivos (com resumo) e Galeria do cliente. Galeria para o cliente sem servidor (pasta ou ZIP com index.html: título, estúdio, mensagem, senha simples, validade, limite de favoritas, download opcional, marca d'água do fotógrafo gravada nas fotos (texto e/ou logotipo, no canto, no centro ou em mosaico, com prévia); sem download, bloqueia botão direito, arrastar, salvar e imprimir, e as fotos podem ir dentro do próprio index.html); o cliente marca favoritas e comenta e devolve um código que se cola em Selecionar → Seleção do cliente (filtro e marca "Cliente", comentários na análise); edição automática em lote: o NORVA Pro aprende o seu estilo com as fotos que você editou (pelo menos 5) e aplica nas demais, somando a correção de luz e cor de cada foto ao seu jeito de editar; vários estilos salvos, intensidade, mesma luz nas fotos da mesma sequência, retoque nos retratos, fotos já editadas preservadas e desfazer o lote; aplicar preset a um conjunto; exportação em fila com pausa, cancelamento, tempo estimado, relatório de falhas; JPEG, PNG ou WebP; perfil de cor sRGB ou Display P3 gravado no arquivo (em P3, cores mais saturadas que o sRGB não são cortadas); redimensionamento; nomes por modelo (`{nome}`, `{seq}`, `{data}`, `{estrelas}`); marca d'água; grava direto numa pasta (Chrome/Edge) ou em ZIPs de 100 fotos |
| Interface | Identidade visual NORVA Pro: Graphite #12353B e Soft Black #111719 na estrutura, Mint Signal #A8F0D0, Warm White #F7F5EF e Mist Gray #D9E0DE nos detalhes; logo oficial (vetores do arquivo original) no topo, no favicon e nos ícones do app. Sem emojis: só ícones desenhados. Português, espanhol e inglês (seletor no topo; a escolha fica guardada; o primeiro idioma segue o do sistema). A galeria do cliente sai no idioma escolhido. Todo botão, aba, campo e controle explica o que faz ao passar o mouse ou focar pelo teclado, com o atalho quando houver; escura, estilo glass, com fundo neutro 18% atrás da foto; modos Simples, Avançado e Técnico; opção "Reduzir transparência"; navegação completa por teclado |

## Desktop: as fotos ficam nas suas pastas

No app desktop, "Adicionar pastas" (ou arrastar pastas para a janela) não copia nada: o catálogo guarda o caminho, a miniatura e as edições. As subpastas entram juntas e arquivos ocultos são ignorados. Se uma foto for movida ou o HD for desconectado, ela aparece como "Arquivo fora do lugar". A exportação grava direto na pasta escolhida e nunca sobrescreve arquivos (cria nome-2, nome-3...).

### Ingestão do cartão e pastas observadas

- **Copiar para / Backup em:** ao importar do cartão, cada foto é copiada para a pasta de trabalho e para o backup, numa subpasta como `2026-12-11 Casamento Ana` (modelo com `{data}` e `{ensaio}`). Cada cópia é conferida por SHA-256; se falhar, a foto não entra e o cartão fica intacto. O catálogo aponta para a cópia de trabalho.
- **Pastas observadas:** o que aparecer nelas (software da câmera, sincronização) entra sozinho. Usa os avisos do próprio sistema operacional (notify), sem varrer o disco.
- **Reconectar:** fotos movidas são encontradas de novo pelo nome e tamanho numa pasta escolhida.

### Leveza

O NORVA Pro não cria arquivos temporários: exportações e cópias são gravadas direto no destino, e o catálogo guarda só miniaturas e edições. Nada fica rodando à toa: as pastas são observadas por eventos do sistema, a checagem de arquivos fora do lugar acontece ao abrir e quando a janela volta ao foco, a IA de rostos é desligada após 45 s sem uso, o cache de miniaturas na memória tem limite e o histograma só é recalculado quando o controle para de mexer.

## Como usar sem instalar nada

Abra `NORVA-PRO.html` (gerado por `npm run build:arquivo`) no Chrome ou no Edge. O catálogo fica salvo no próprio navegador.

## App desktop

```bash
npm run tauri dev                 # abre o app desktop em modo de desenvolvimento
npm run tauri build               # gera o instalador do sistema atual
```

Os instaladores de Windows, macOS e Linux são gerados no GitHub Actions (`.github/workflows/desktop.yml`) a cada tag `v*`.
Requisitos para compilar localmente: Node 22, Rust estável e as [dependências do Tauri](https://v2.tauri.app/start/prerequisites/).

## Desenvolvimento

```bash
npm install
npm run dev            # servidor de desenvolvimento
npm test               # testes unitários do núcleo (TypeScript)
npm run wasm           # recompila o núcleo Rust para WebAssembly (precisa de wasm-bindgen-cli)
cargo test --manifest-path core-rs/Cargo.toml   # testes do núcleo Rust
faceid-rs/build-wasm.sh  # recompila a rede de reconhecimento de pessoas (src/core/ia/faceid.wasm.gz)
npm run build          # build web (pasta dist)
npm run build:arquivo  # um único HTML que abre com clique duplo (pasta dist-single)
```

## Estrutura

```
core-rs/       núcleo Rust (lys-core): leitura e revelação de RAW; vendor/rawler com ajuste para WebAssembly
tether-rs/     tethering: protocolo PTP (Canon EOS e Sony), USB direto (nusb) e Windows Portable Devices; câmera simulada para os testes
faceid-rs/     reconhecimento de pessoas: rede SFace em Rust puro (sem dependências), compilada para WebAssembly com SIMD; tools/converter.py gera o modelo compacto (8 bits nas convoluções, 4 bits na camada final)
src-tauri/     app desktop (Tauri 2) que chama o núcleo nativo
src/core/      núcleo da interface: tipos, ajustes, análise, estilo aprendido e edição em lote (style.ts, autoEdit.ts), IA de rostos (faces*.ts, modelos em ia/), ajuste automático, renderizador WebGL, catálogo, histórico, exportação
src/ui/        telas: Importar, Selecionar, Pessoas, Editar, Lote
src/i18n/      idiomas: dicionários es.json e en.json e um tradutor leve (um MutationObserver, desligado em português)
src/App.tsx    casca da aplicação e estado do catálogo
```

O núcleo (`src/core`) não depende de React, para poder ser trocado pelo núcleo Rust/wgpu no desktop sem mexer nas telas.

## Próximas etapas

1. Tethering: conferir com câmeras reais (Canon EOS e Sony) e ajustar o que cada modelo pedir; depois, ajustes da câmera pelo app (ISO, velocidade, abertura) e visão ao vivo.
2. Galeria hospedada pelo NORVA Pro, com link curto e seleção que volta sozinha (exige servidor e conta); hoje a galeria é um arquivo que você publica onde quiser.
