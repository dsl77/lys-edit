/**
 * Marca do NORVA Pro: o N de duas barras em menta (Mint Signal) cortadas por uma faixa
 * diagonal clara (Warm White). Os mesmos polígonos servem para o ícone do app e o favicon.
 */
export const MARK = {
  left: '4.5,7.2 10,12.6 10,28.6 4.5,26.6',
  right: '22,5.6 27.5,3.4 27.5,24.8 22,19.4',
  band: '6.8,3.4 12.9,3.4 25.4,28.6 19.3,28.6',
}

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <polygon points={MARK.left} fill="#a8f0d0" />
      <polygon points={MARK.right} fill="#a8f0d0" />
      <polygon points={MARK.band} fill="#f7f5ef" />
    </svg>
  )
}
