import { FULL_VIEWBOX, LOGO_DIAG, LOGO_MINT, LOGO_WORD, MARK_VIEWBOX } from './logoPaths'

/**
 * Logo do NORVA Pro na versão para fundo escuro: barras em Mint Signal, diagonal e nome em
 * Warm White. `full` mostra a marca com o nome; sem ele, só o N.
 */
export function Logo({ height = 26, full = false }: { height?: number; full?: boolean }) {
  const [, , w, h] = (full ? FULL_VIEWBOX : MARK_VIEWBOX).split(' ').map(Number)
  return (
    <svg className="logo" height={height} width={Math.round((height * w) / h)} viewBox={full ? FULL_VIEWBOX : MARK_VIEWBOX} aria-hidden="true">
      {LOGO_MINT.map((d) => (
        <path key={d.slice(0, 12)} d={d} fill="#a8f0d0" />
      ))}
      {LOGO_DIAG.map((d) => (
        <path key={d.slice(0, 12)} d={d} fill="#f7f5ef" />
      ))}
      {full && LOGO_WORD.map((d) => <path key={d.slice(0, 12)} d={d} fill="#f7f5ef" />)}
    </svg>
  )
}
