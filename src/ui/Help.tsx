import { CircleHelp, X } from 'lucide-react'
import { useEffect } from 'react'

/** Guia rápido e atalhos de teclado. Abre pelo botão Ajuda ou pela tecla "?". */
const AREAS: [string, string][] = [
  ['Importar', 'Traz fotos de pastas, do cartão ou da câmera conectada. No computador, as fotos continuam onde estão; o catálogo guarda só uma prévia leve.'],
  ['Selecionar', 'Escolha, rejeite e dê estrelas. A IA marca olhos fechados, fotos desfocadas e a melhor de cada rajada.'],
  ['Pessoas', 'Junta as fotos de cada convidado pelo rosto, para entregar ou editar por pessoa.'],
  ['Editar', 'Ajustes de luz e cor, retoque, pincel de manchas, ajustes locais, presets, comparação e prova de impressão.'],
  ['Lote', 'Edição automática que aprende seu estilo, presets em várias fotos, exportação e galeria do cliente.'],
]

const KEYS: [string, string][] = [
  ['P / X / U', 'escolher, rejeitar, tirar marca (Selecionar)'],
  ['0 a 5', 'estrelas (Selecionar)'],
  ['Setas', 'foto anterior e próxima'],
  ['Enter', 'abrir no editor'],
  ['G / Espaço / C / N', 'grade, foto ampliada, comparar, selecionadas juntas (Selecionar)'],
  ['Delete', 'remover do NORVA Pro ou apagar do disco (pergunta antes)'],
  ['+ / -', 'aumentar e diminuir o zoom'],
  ['Rodinha do mouse', 'zoom em volta do cursor'],
  ['Z', 'alternar entre 100% e ajustar à tela'],
  ['Ctrl + 0', 'ajustar à tela'],
  ['Y (segurar)', 'ver o antes'],
  ['B', 'antes e depois: barra, lado a lado, desligado'],
  ['F', 'tela cheia (ESC sai)'],
  ['L', 'luzes apagadas: escurecer, apagar, acender'],
  ['H', 'pincel de manchas (ESC desliga)'],
  ['R', 'cortar e endireitar (Enter ou ESC conclui)'],
  ['A', 'ajuste automático'],
  ['M / J / S', 'máscaras, recortes, prova de impressão'],
  ['Ctrl + Z / Ctrl + Y', 'desfazer e refazer'],
  ['Ctrl + Shift + C / V', 'copiar e colar ajustes'],
  ['?', 'abrir esta ajuda'],
]

export function HelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [onClose])
  return (
    <div className="help-back" onClick={onClose}>
      <div className="glass help" role="dialog" aria-label="Ajuda do NORVA Pro" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>
            <CircleHelp size={18} /> Ajuda
          </h2>
          <button className="btn small" aria-label="Fechar ajuda" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <div className="help-cols">
          <section>
            <h3>Áreas do sistema</h3>
            {AREAS.map(([t, d]) => (
              <p key={t}>
                <b>{t}</b>
                <br />
                <span className="quiet">{d}</span>
              </p>
            ))}
          </section>
          <section>
            <h3>Atalhos de teclado</h3>
            <dl className="help-keys">
              {KEYS.map(([k, d]) => (
                <div key={k}>
                  <dt>
                    <kbd>{k}</kbd>
                  </dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
            <p className="quiet">Passe o mouse sobre qualquer botão ou campo para ver o que ele faz.</p>
          </section>
        </div>
      </div>
    </div>
  )
}
