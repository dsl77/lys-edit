import { closestLabel, ptAttr, ptText, tr } from '../i18n'
/** Texto visível de um controle, sem números e contagens: "Escolhidas (12)" → "Escolhidas". */
export function hintKey(text: string): string {
  return text
    .replace(/\(.*?\)/g, '')
    .replace(/[+-]?\d+([.,]\d+)?\s*(%|EV|px)?/g, '')
    .replace(/[…:·★]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** Dicas de botões, abas e campos, pelo texto visível (normalizado por `hintKey`). */
export const HINTS: Record<string, string> = {
  "observar uma pasta": "Escolhe uma pasta para o NORVA Pro observar: toda foto nova que aparecer nela (vinda do software da câmera, por exemplo) entra sozinha no catálogo.",
  "câmera": "Câmera ligada pelo cabo USB (Canon EOS ou Sony). Se ela não aparecer, confira se está ligada e clique em Procurar câmeras.",
  "diminuir zoom": "Diminui o zoom da foto. Atalho: tecla menos (-). A rodinha do mouse também aproxima e afasta, em volta do cursor.",
  "ajustar à tela": "Mostra a foto inteira na tela. Clique de novo para ver em 100% (pixel a pixel). Atalho: Z alterna; Ctrl+0 ajusta.",
  "aumentar zoom": "Aumenta o zoom da foto. Atalho: tecla mais (+). Com zoom, arraste a foto para andar por ela.",
  "antes e depois com barra": "Mostra o antes e o depois na mesma foto, separados por uma barra vertical que você arrasta com o mouse. Atalho: B.",
  "antes e depois lado a lado": "Mostra a foto original à esquerda e a editada à direita, lado a lado, com o mesmo zoom. Atalho: B duas vezes.",
  "visualização de referência": "VR: coloca outra foto do ensaio à esquerda como referência, para deixar a foto atual com o mesmo estilo e cor.",
  "luzes apagadas": "Escurece tudo em volta da foto. Primeiro clique escurece, segundo apaga tudo, terceiro acende. Atalho: L. Clique fora da foto para acender.",
  "tela cheia": "Mostra a foto na tela inteira, sem painéis. Atalho: F. ESC sai.",
  "sair da tela cheia": "Volta para a tela normal com os painéis. Atalho: ESC ou F.",
  "barra do antes e depois": "Arraste para os lados: à esquerda da barra fica o antes, à direita o depois. Setas do teclado também movem.",
  "foto de referência": "Foto do ensaio mostrada à esquerda na visualização de referência.",
  "ajuda": "Abre o guia rápido com o que cada área faz e todos os atalhos de teclado. Atalho: ?.",
  "fechar ajuda": "Fecha a ajuda. Atalho: ESC.",
  "preset ao capturar": "Preset aplicado sozinho em cada foto assim que ela chega da câmera, já editada no catálogo. Pode trocar no meio da sessão; vale para as próximas fotos.",
  "procurar câmeras": "Procura de novo as câmeras ligadas no USB.",
  "escolher pasta da câmera": "Pasta onde cada foto da câmera é gravada assim que chega. Sem escolher, usa a pasta de trabalho da ingestão, na subpasta do ensaio.",
  "só no computador": "A câmera não grava no cartão: a foto vai só para o computador. Deixe desmarcado para ter as duas cópias.",
  "mostrar cada foto nova assim que chega": "Seleciona e mostra a última foto recebida na tela em que você estiver (Selecionar ou Editar).",
  "conectar câmera": "Conecta na câmera escolhida. A partir daí, cada foto feita nela é gravada na pasta e entra sozinha no catálogo.",
  "disparar": "Faz a câmera fotografar agora, como apertar o botão do obturador.",
  "disparar a câmera": "Câmera conectada: clique para fotografar agora. O número é quantas fotos já chegaram nesta conexão.",
  "desconectar": "Solta a câmera. As fotos já recebidas continuam no catálogo e na pasta.",
  "pessoas": "Separa as fotos por pessoa: reconhece quem aparece em cada foto, neste computador, para dar nomes e criar galerias por convidado.",
  "encontrar pessoas": "Analisa os rostos das fotos que ainda não passaram pela busca e agrupa por pessoa. Roda neste computador, em segundo plano; dá para parar e continuar depois.",
  "parar busca": "Interrompe a busca. O que já foi analisado fica guardado; clique em Encontrar pessoas para continuar de onde parou.",
  "agrupamento": "Quão parecidos os rostos precisam ser para ficarem juntos. Solto junta mais (use se a mesma pessoa aparece em vários grupos); Rigoroso separa mais (use se pessoas diferentes ficaram juntas).",
  "mostrar quem aparece em uma foto só": "Mostra também os rostos que aparecem em uma única foto, como convidados de passagem e pessoas ao fundo.",
  "todas as pessoas": "Volta para a lista de todas as pessoas encontradas.",
  "nome da pessoa": "Nome de quem aparece nestas fotos. Com nome, a pessoa fica guardada e as próximas fotos dela entram sozinhas no grupo. Usar o mesmo nome em dois grupos junta os dois. Apagar o nome esquece a pessoa.",
  "selecionar estas fotos": "Seleciona todas as fotos desta pessoa e abre a área Selecionar com elas.",
  "galeria desta pessoa": "Abre o Lote só com as fotos desta pessoa, na etapa Galeria do cliente. A pessoa precisa ter um nome.",
  "esquecer esta pessoa": "Apaga o nome e as correções desta pessoa. Os rostos voltam a ser agrupados automaticamente; nenhuma foto é apagada.",
  "juntar com": "Se esta pessoa e outra da lista são a mesma, escolha a outra aqui para juntar os rostos num grupo só.",
  "não é esta pessoa": "Tira este rosto do grupo (reconhecimento errado). Ele não volta a ser agrupado.",
  "de uma pessoa": "Usa no lote só as fotos em que a pessoa escolhida aparece. Rejeitadas ficam de fora. Dê nomes às pessoas na área Pessoas.",
  "pessoa": "Pessoa cujas fotos formam o lote. Só aparecem pessoas que já têm nome na área Pessoas.",
  "perfil de câmera": "Cor de partida da revelação do RAW, antes dos seus ajustes. \"Padrão do NORVA Pro\" usa a matriz da câmera; carregue um perfil DCP (da Adobe, do fabricante ou feito com cartela de cor) para outra interpretação de cor. Só para fotos RAW.",
  "remover perfil de câmera": "Tira este perfil DCP da lista. As fotos que o usavam voltam ao padrão; o arquivo no seu computador não é apagado.",
  "remover perfil": "Tira este perfil ICC da lista. O arquivo original no seu computador não é apagado.",
  "simular papel": "Mostra também a cor e o brilho do papel (branco do papel e preto da tinta), como no impresso de verdade.",
  "intenção da prova": "Como as cores fora do papel são trazidas para dentro. Perceptual comprime todas as cores de leve; colorimétrico relativo mantém as que cabem e corta só as de fora. Use a que o laboratório indicar.",
  "edição automática": "Corrige luz e cor de cada foto do lote e aplica por cima o estilo que o sistema aprendeu das suas edições.",
  "aplicar preset": "Aplica os ajustes de um preset salvo em todas as fotos do lote.",
  "exportar arquivos": "Gera os arquivos finais (JPEG, PNG ou WebP) das fotos do lote, numa pasta ou em ZIP.",
  "galeria do cliente": "Cria uma página com as fotos do lote para o cliente escolher as favoritas.",
  "mínimo de estrelas": "Número mínimo de estrelas para a foto entrar no lote.",
  "prova de impressão": "Simula na tela como a foto sai impressa no papel escolhido: branco do papel, preto da tinta e cores que o papel não alcança. É uma aproximação, sem o perfil ICC do laboratório; não altera a foto nem a exportação.",
  "papel da prova": "Papel ou perfil que a prova simula. Os quatro primeiros são aproximações; em Perfis ICC, carregue o perfil do seu laboratório ou gráfica (.icc ou .icm) para uma prova exata.",
  "fora do papel": "Pinta de cinza as cores que esse papel não consegue reproduzir. Reduza a saturação delas para a impressão sair fiel.",
  'idioma da galeria': 'Idioma da página que o cliente recebe (português, espanhol ou inglês). Começa no idioma da interface.',
  idioma: 'Muda o idioma da interface: português, espanhol ou inglês. A escolha fica guardada neste computador.',
  "importar": "Trazer fotos do cartão, de pastas ou arquivos para o catálogo.",
  "selecionar": "Escolher as melhores fotos: estrelas, escolher/rejeitar e sugestões da IA.",
  "editar": "Ajustar luz, cor, retoque e ajustes locais da foto aberta.",
  "lote": "Editar várias fotos de uma vez e exportar.",
  "simples": "Mostra só os controles essenciais. Bom para começar.",
  "avançado": "Mostra todos os controles de edição.",
  "técnico": "Mostra tudo, mais dados técnicos como o tempo de prévia.",
  "reduzir transparência": "Deixa os painéis opacos: mais contraste e menos esforço da placa de vídeo.",
  "fotosescolhidas": "Quantas fotos há no catálogo e quantas você escolheu.",
  "escolher fotos": "Abre a janela para escolher arquivos de foto (RAW, JPEG, PNG, WebP, AVIF).",
  "escolher pasta": "Importa todas as fotos de uma pasta, incluindo subpastas.",
  "adicionar fotos": "Abre a janela para escolher arquivos de foto. No desktop, as fotos ficam onde estão.",
  "adicionar pastas": "Importa todas as fotos de uma ou mais pastas. No desktop, as fotos ficam onde estão.",
  "ir para a seleção": "Vai para a tela Selecionar para escolher as melhores fotos.",
  "esvaziar catálogo": "Remove todas as fotos do catálogo do NORVA Pro. No desktop, os arquivos originais não são apagados.",
  "copiar para": "Pasta de trabalho para onde as fotos do cartão são copiadas, com conferência de integridade.",
  "backup em": "Segunda cópia de segurança, conferida, em outro disco.",
  "nome do ensaio": "Nome usado na subpasta e para identificar este trabalho. Ex.: Casamento Ana e Leo.",
  "subpasta": "Modelo do nome da subpasta criada para cada importação. {data} e {ensaio} viram a data e o nome do ensaio.",
  "não copiar": "Não copia: usa as fotos no lugar onde estão.",
  "sem backup": "Não faz a segunda cópia de segurança.",
  "parar de observar": "Para de importar sozinho as fotos novas desta pasta.",
  "observar pasta": "Escolhe uma pasta que o NORVA Pro acompanha: fotos novas entram no catálogo sozinhas.",
  "pastas observadas": "Pastas acompanhadas pelo NORVA Pro: fotos novas entram no catálogo sozinhas.",
  "reconectar foto": "Procura fotos que mudaram de lugar (pelo nome e tamanho) e volta a ligá-las ao catálogo.",
  "reconectar fotos": "Procura fotos que mudaram de lugar (pelo nome e tamanho) e volta a ligá-las ao catálogo.",
  "todas": "Mostra todas as fotos.",
  "escolhidas": "Mostra só as fotos que você escolheu (P).",
  "rejeitadas": "Mostra só as fotos rejeitadas (X).",
  "sem marcação": "Mostra as fotos que ainda não foram escolhidas nem rejeitadas.",
  "com problemas": "Mostra fotos que a análise marcou como desfocadas, estouradas ou escuras.",
  "olhos fechados": "Mostra fotos em que a IA viu alguém de olhos fechados.",
  "sugeridas pela ia": "Mostra as fotos que a IA sugere escolher (a melhor de cada sequência).",
  "aceitar sugestões da ia": "Escolhe e rejeita as fotos conforme a sugestão da IA. Dá para desfazer.",
  "desfazer sugestões": "Volta as marcações de antes de aceitar as sugestões da IA.",
  "analisar rostos": "Roda a IA de rostos nas fotos que ainda não foram analisadas (olhos fechados, foco no rosto).",
  "tamanho das miniaturas": "Aumenta ou diminui as miniaturas da grade.",
  "escolher p": "Marca a foto como escolhida. Atalho: P.",
  "escolher": "Marca a foto como escolhida. Atalho: P.",
  "rejeitar x": "Marca a foto como rejeitada; ela fica fora do lote. Atalho: X.",
  "rejeitar": "Marca a foto como rejeitada; ela fica fora do lote. Atalho: X.",
  "estrelas": "Dá de 1 a 5 estrelas à foto. Atalhos: teclas 1 a 5; 0 tira as estrelas.",
  "antes": "Segure para ver a foto original, sem ajustes. Atalho: segure Y.",
  "máscaras": "Mostra as áreas que a IA encontrou: pele, olhos, dentes e pessoa. Atalho: M.",
  "recortes": "Pinta de vermelho as áreas estouradas e de azul as sombras sem detalhe. Atalho: J.",
  "auto": "Ajuste automático de exposição e cor, expondo pela pele quando há rosto. Atalho: A.",
  "ajuste automático": "Ajuste automático de exposição e cor, expondo pela pele quando há rosto. Atalho: A.",
  "foto anterior": "Abre a foto anterior. Atalho: seta para a esquerda.",
  "próxima foto": "Abre a próxima foto. Atalho: seta para a direita.",
  "só escolhidas": "Mostra na tira só as fotos que você escolheu.",
  "desfazer": "Desfaz o último ajuste. Atalho: Ctrl+Z.",
  "refazer": "Refaz o ajuste desfeito. Atalho: Ctrl+Shift+Z.",
  "redefinir ajustes": "Volta a foto ao original, sem nenhum ajuste (fica no histórico).",
  "salvar versão": "Guarda os ajustes atuais com um nome, para comparar ou voltar depois.",
  "salvar ajustes como preset": "Guarda os ajustes atuais como preset, para aplicar em outras fotos.",
  "copiar": "Copia os grupos de ajustes marcados acima. Atalho: Ctrl+Shift+C.",
  "colar": "Cola nesta foto os ajustes copiados. Atalho: Ctrl+Shift+V.",
  "sincronizar": "Aplica os grupos marcados desta foto em todas as fotos selecionadas na tira.",
  "balanço de branco": "Inclui temperatura e matiz ao copiar ou sincronizar.",
  "tom": "Inclui exposição, contraste, altas luzes, sombras, brancos e pretos ao copiar ou sincronizar.",
  "presença": "Inclui vibração, saturação e nitidez ao copiar ou sincronizar.",
  "hsl": "Inclui os ajustes de cor por faixa ao copiar ou sincronizar.",
  "separação de tons": "Inclui a separação de tons ao copiar ou sincronizar.",
  "retrato": "Inclui o retoque de pele, olhos, dentes, olheiras e imperfeições ao copiar ou sincronizar.",
  "efeitos": "Inclui vinheta e desfoque de fundo ao copiar ou sincronizar.",
  "ajustes locais": "Inclui gradientes, radiais e pincéis ao copiar ou sincronizar.",
  "manchas": "Inclui os pontos de remoção de manchas ao copiar ou sincronizar (útil para sujeira no sensor).",
  "histograma": "Distribuição dos tons de vermelho, verde e azul, do preto (esquerda) ao branco (direita).",
  "onda": "Forma de onda: brilho de cada coluna da foto, da esquerda para a direita.",
  "parade": "Parade RGB: forma de onda separada por canal, para achar dominantes de cor.",
  "vetor": "Vetorscópio: matiz e saturação das cores. A linha laranja marca os tons de pele.",
  "mostrar recortes na foto": "Os triângulos acendem quando há recorte. Clique para ver na foto (J).",
  "matiz": "Aba do HSL: muda o tom de cada faixa de cor (ex.: deixar o verde mais amarelado).",
  "saturação": "Aba do HSL: deixa cada faixa de cor mais intensa ou mais apagada.",
  "luminância": "Aba do HSL: clareia ou escurece cada faixa de cor.",
  "gradiente": "Novo ajuste em degradê, como um filtro graduado (ex.: escurecer o céu).",
  "radial": "Novo ajuste em elipse, para destacar ou escurecer uma região.",
  "pincel": "Novo ajuste pintado à mão, só onde você passar o pincel.",
  "inverter": "Troca a área do ajuste local: passa a agir fora da máscara.",
  "máscara": "Mostra em vermelho onde o ajuste local age.",
  "remover ajuste local": "Apaga o ajuste local selecionado.",
  "apagar": "Alterna o pincel para borracha, que apaga partes da máscara.",
  "borracha": "Alterna o pincel para borracha, que apaga partes da máscara.",
  "pincel de manchas": "Liga o pincel para remover manchas, sujeira do sensor e pequenos objetos. Atalho: H. ESC desliga.",
  "concluir": "Desliga o pincel de manchas. Atalho: H ou ESC.",
  "corrigir": "Copia a textura de outro lugar e ajusta a luz e a cor ao entorno. Ideal para pele e céu.",
  "clonar": "Copia exatamente outro lugar da foto, sem ajustar cor. Ideal para bordas e padrões.",
  "apagar ponto": "Apaga o ponto selecionado. Atalho: Delete.",
  "apagar todos": "Apaga todos os pontos de remoção de manchas desta foto.",
  "origem da correção": "De onde a textura é copiada. Arraste para escolher outro lugar.",
  "ponto corrigido": "Arraste para mover o ponto. Selecionado, mostra a origem tracejada.",
  "ponto clonado": "Arraste para mover o ponto. Selecionado, mostra a origem tracejada.",
  "selecionadas": "Usa no lote as fotos selecionadas na grade ou na tira.",
  "por estrelas": "Usa no lote as fotos com um mínimo de estrelas.",
  "todas, menos rejeitadas": "Usa no lote todas as fotos que não foram rejeitadas.",
  "só correção automáticaexposição, balanço de branco e recuperação de luzes, foto a foto.": "Edita cada foto só com a correção automática de luz e cor, sem estilo pessoal.",
  "aprender meu estiloa partir das fotos que você já editou .": "Cria um estilo a partir das fotos que você editou: o NORVA Pro aprende o seu jeito de editar.",
  "aprender com fotos": "Analisa as fotos editadas e salva o estilo. Leva poucos segundos e não cria arquivos.",
  "todas as editadas": "Aprende com todas as fotos que você editou no catálogo.",
  "editadas e selecionadas": "Aprende só com as fotos editadas que estão selecionadas.",
  "nome do estilo": "Nome para reconhecer o estilo depois. Ex.: Casamento claro.",
  "intensidade do estilo": "Quanto do seu estilo entra. A correção de luz e cor de cada foto entra sempre.",
  "mesma luz em fotos da mesma sequência": "Fotos da mesma rajada recebem a mesma exposição e cor, para a galeria não variar.",
  "retoque de pele e olhos nos retratos": "Aplica o retoque aprendido só nas fotos com rosto.",
  "refazer fotos que eu já editei": "Ligado, também reedita as fotos que você ajustou à mão. Desligado, elas ficam como estão.",
  "editar fotos automaticamente": "Edita as fotos do lote com a correção automática e o estilo escolhido.",
  "desfazer este lote": "Volta as fotos para como estavam antes da última edição automática.",
  "fechar": "Fecha este painel.",
  "favoritas do cliente": "Mostra as fotos que o cliente marcou como favoritas na galeria.",
  "seleção do cliente": "Cola o código que o cliente enviou pela galeria para marcar as favoritas dele.",
  "código da seleção do cliente": "Cole a mensagem inteira do cliente; o NORVA Pro acha o código NORVA-SELECAO sozinho.",
  "marcar as favoritas como escolhidas": "Além da marca Cliente, marca as favoritas como escolhidas (P).",
  "aplicar seleção": "Marca no catálogo as favoritas e os comentários do cliente.",
  "título da galeria": "Nome que aparece no topo da galeria. Ex.: Casamento Ana e Leo.",
  "nome do estúdio": "Sua marca, mostrada discretamente acima do título.",
  "mensagem para o cliente": "Texto de boas-vindas com a orientação para escolher as fotos.",
  "senha": "Senha pedida ao abrir a galeria. É uma porta simples, não uma proteção forte. Vazio, abre direto.",
  "válida até": "Depois desta data a galeria mostra que expirou. Vazio, não expira.",
  "limite de favoritas": "Quantas fotos o cliente pode escolher (ex.: as do álbum). 0 deixa sem limite.",
  "tamanho das fotos na galeria": "Fotos menores carregam mais rápido no celular; 2048 px fica nítido na maioria das telas.",
  "permitir que o cliente baixe as fotos": "Ligado, mostra o botão Baixar. Desligado, a galeria bloqueia botão direito, arrastar, salvar e imprimir as fotos.",
  "marca d'água do fotógrafo": "Grava o seu nome ou logotipo nas fotos da galeria. Protege contra uso das fotos antes da compra.",
  "texto da marca d'água": "Texto gravado nas fotos. Vazio, usa o nome do estúdio.",
  "canto": "Marca discreta no canto inferior direito.",
  "centro": "Marca grande no centro da foto: mais difícil de remover.",
  "mosaico": "Marca repetida em diagonal pela foto toda: a proteção mais forte.",
  "escolher logotipo": "Escolhe o logotipo do estúdio (de preferência PNG com fundo transparente). Fica guardado para as próximas galerias.",
  "trocar logotipo": "Escolhe outro logotipo para a marca d'água.",
  "usar logotipo": "Inclui o logotipo na marca d'água, ao lado do texto.",
  "remover logotipo": "Apaga o logotipo guardado.",
  "prévia da marca d'água": "Como a marca d'água vai ficar, sobre a primeira foto do lote.",
  "fotos dentro do arquivo da galeria": "As fotos vão dentro do index.html, num arquivo só: o cliente não recebe os JPEGs soltos. Ideal até umas 150 fotos; acima disso, desligue e publique a pasta.",
  "usar a marca d'água das opções de saída": "Aplica nas fotos da galeria a marca d'água configurada ao lado.",
  "criar galeria numa pasta": "Gera as fotos e o index.html numa pasta. Use uma pasta vazia. Dá para publicar em qualquer hospedagem.",
  "criar galeria em zip": "Gera um ZIP com as fotos e o index.html, para enviar ao cliente ou publicar.",
  "cor lisa": "Troca o fundo atrás da pessoa por uma cor lisa.",
  "estúdio": "Troca o fundo por um degradê de estúdio: centro claro e bordas mais escuras.",
  "imagem": "Troca o fundo por uma imagem sua (paisagem, textura, cenário).",
  "cor do fundo": "Escolhe a cor do novo fundo.",
  "cor do centro": "Cor do centro do fundo de estúdio, atrás da pessoa.",
  "cor das bordas": "Cor das bordas do fundo de estúdio.",
  "trocar imagem de fundo": "Escolhe outra imagem para o fundo. Ela fica guardada no catálogo para usar de novo.",
  "imagem de fundo": "Escolhe a imagem que vai atrás da pessoa.",
  "troca de fundo": "Inclui a troca de fundo (tipo, cores e imagem) ao copiar ou sincronizar.",
  "preset": "Escolha um preset salvo no editor para aplicar no lote.",
  "aplicar em fotos": "Aplica o preset escolhido em todas as fotos do lote.",
  "exportar para uma pasta": "Salva as fotos editadas direto numa pasta do computador.",
  "exportar em zip": "Baixa as fotos editadas num arquivo ZIP (partes de 100 fotos).",
  "pausar": "Pausa a exportação. Dá para retomar depois.",
  "retomar": "Continua a exportação pausada.",
  "cancelar": "Interrompe o trabalho em andamento.",
  "novo lote": "Limpa o resultado da exportação para montar outro lote.",
  "perfil de cor": "sRGB funciona em qualquer lugar. Display P3 guarda cores mais saturadas para iPhone, Mac e telas modernas; outras telas mostram como sRGB.",
  "formato": "Tipo de arquivo de saída. JPEG para entregar; PNG sem perda; WebP menor para web.",
  "qualidade": "Qualidade da compressão. 90 é um bom equilíbrio entre qualidade e tamanho.",
  "lado maior": "Tamanho do lado maior da foto em pixels. 0 mantém o tamanho original.",
  "original": "Mantém o tamanho original da foto.",
  "nome dos arquivos": "Modelo do nome dos arquivos. {nome}, {seq}, {data} e {estrelas} são trocados por valores de cada foto.",
  "marca d'água": "Texto escrito discretamente no canto das fotos exportadas. Vazio, não há marca d'água.",
  "opacidade": "Quanto a marca d'água aparece: 10% quase invisível, 100% totalmente visível.",
  "mínimo": "Número mínimo de estrelas para a foto entrar no lote.",
}

/** Dicas dos controles deslizantes, pelo rótulo. */
export const SLIDER_HINTS: Record<string, string> = {
  "temperatura": "Esfria (azul) ou esquenta (amarelo) a foto.",
  "matiz": "Corrige dominante verde ou magenta.",
  "exposição": "Clareia ou escurece a foto inteira, em pontos de luz (EV).",
  "contraste": "Aumenta ou diminui a diferença entre claros e escuros.",
  "altas luzes": "Recupera (negativo) ou clareia (positivo) as áreas mais claras, como céu e vestido de noiva.",
  "sombras": "Abre (positivo) ou fecha (negativo) as áreas escuras.",
  "brancos": "Define o ponto mais claro da foto.",
  "pretos": "Define o ponto mais escuro da foto.",
  "vibração": "Intensifica as cores menos saturadas, protegendo os tons de pele.",
  "saturação": "Intensifica ou apaga todas as cores por igual.",
  "nitidez": "Realça os detalhes finos. Use com moderação.",
  "suavizar pele": "Suaviza a pele detectada pela IA, preservando olhos, sobrancelhas e lábios.",
  "realçar olhos": "Clareia e dá brilho aos olhos detectados pela IA.",
  "clarear dentes": "Clareia e tira o amarelado dos dentes detectados pela IA.",
  "suavizar olheiras": "Clareia a área abaixo dos olhos.",
  "remover imperfeições": "Some com espinhas e manchinhas pequenas da pele.",
  "vinheta": "Escurece (negativo) ou clareia (positivo) as bordas da foto.",
  "desfocar fundo": "A IA recorta a pessoa e desfoca o fundo, como uma lente mais aberta.",
  "sombras intensidade": "Quanto da cor escolhida entra nas sombras.",
  "sombras matiz": "Cor aplicada nas sombras (separação de tons).",
  "altas luzes intensidade": "Quanto da cor escolhida entra nas altas luzes.",
  "altas luzes matiz": "Cor aplicada nas altas luzes (separação de tons).",
  "equilíbrio": "Define onde termina a cor das sombras e começa a das altas luzes.",
  "intensidade do estilo": "Quanto do seu estilo entra. A correção de luz e cor de cada foto entra sempre.",
  "tamanho do pincel": "Tamanho do círculo de correção, em % da largura da foto.",
  "tamanho": "Tamanho do círculo, em % da largura da foto.",
  "desfocar imagem de fundo": "Desfoca a imagem de fundo, como se estivesse longe da lente. Ajuda a parecer natural.",
  "borda do recorte": "Encolhe (negativo) ou expande (positivo) o recorte da pessoa, para acertar cabelo e ombros.",
  "suavidade da borda": "Deixa a borda mais dura (0) ou mais suave (100), para a correção não aparecer.",
  "opacidade da marca": "Quanto a marca aparece: pouco é discreto, muito protege mais.",
  "tamanho da marca": "Tamanho da marca em relação à foto.",
  "suavidade": "Deixa a borda do ajuste mais dura (0) ou mais suave (100).",
  "qualidade": "Qualidade da compressão. 90 é um bom equilíbrio entre qualidade e tamanho.",
  "vermelho": "Ajusta só os tons de vermelho da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "laranja": "Ajusta só os tons de laranja da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "amarelo": "Ajusta só os tons de amarelo da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "verde": "Ajusta só os tons de verde da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "ciano": "Ajusta só os tons de ciano da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "azul": "Ajusta só os tons de azul da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "roxo": "Ajusta só os tons de roxo da foto (conforme a aba Matiz, Saturação ou Luminância).",
  "magenta": "Ajusta só os tons de magenta da foto (conforme a aba Matiz, Saturação ou Luminância).",
}

function labelOf(el: Element): string {
  if (el.classList.contains('slider')) {
    const l = el.querySelector('label')
    return l ? ptText(l) : ''
  }
  const aria = ptAttr(el, 'aria-label')
  if (aria) return aria
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    const node = el.labels?.[0] ?? el.closest('.field')?.querySelector('label') ?? el.closest('label')
    const l = node ? ptText(node) : ''
    if (l) return l
    const ph = ptAttr(el, 'placeholder')
    if (el instanceof HTMLInputElement && ph) return ph
  }
  return ptText(el)
}

const LOTE_HINTS: Record<string, string> = {
  escolhidas: 'Usa no lote só as fotos que você escolheu.',
  selecionadas: 'Usa no lote as fotos selecionadas na grade ou na tira.',
}

const SHORTCUT = /^(ctrl|shift|seta|segure|delete|[a-z]$|[a-z]:)/i

/** Atalho curto vindo do `title` antigo (ex.: "A", "Ctrl+Z"), para mostrar junto da dica. */
export function shortcutOf(title: string | null): string | undefined {
  return title && title.length <= 24 && SHORTCUT.test(title) ? title : undefined
}

export function hintFor(el: Element): string | undefined {
  const key = hintKey(labelOf(el))
  if (el.classList.contains('slider')) {
    const s = SLIDER_HINTS[key]
    return `${tr(s ?? 'Arraste para ajustar.')} ${tr('Clique duplo volta ao padrão.')}`
  }
  if (closestLabel(el, 'Fila de processamento') && LOTE_HINTS[key]) return LOTE_HINTS[key]
  if (closestLabel(el, 'Tipo de fundo') && key === 'original') return 'Mantém o fundo original da foto.'
  if (el.closest('.cell')) return 'Clique para selecionar, Ctrl+clique para várias. Enter abre no editor; P escolhe, X rejeita, 1 a 5 dá estrelas.'
  if (el.closest('.strip')) return 'Clique para abrir esta foto. Ctrl+clique seleciona várias para sincronizar ajustes.'
  if (el.closest('.list') && (() => { const a = el.closest('aside'); return a ? ptAttr(a, 'aria-label')?.startsWith('Histórico') : false })()) return 'Volta a foto para este passo do histórico.'
  if (el.closest('.locals-list')) return 'Seleciona este ajuste local para editar ou mover.'
  if (el.closest('.person-card')) return 'Abre esta pessoa para dar nome, conferir os rostos, corrigir enganos e criar a galeria dela.'
  if (el.closest('.style-card') && !HINTS[key]) return 'Usa este estilo na edição automática.'
  return HINTS[key]
}

if (typeof window !== 'undefined') (window as unknown as Record<string, unknown>).__lysHint = { hintKey, labelOf, HINTS, hintFor: (el: Element) => hintFor(el) }
