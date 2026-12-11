/** Marca do NORVA PRO: uma lente de vidro com um feixe de luz. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="lys-g1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c4eefd" />
          <stop offset="1" stopColor="#3f9fe0" />
        </linearGradient>
        <linearGradient id="lys-g2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd2ad" />
          <stop offset="1" stopColor="#ff9a62" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#lys-g1)" />
      <circle cx="16" cy="16" r="8.5" fill="none" stroke="#062030" strokeWidth="2.2" />
      <circle cx="16" cy="16" r="3.2" fill="#062030" />
      <path d="M21.5 6.5 L25.5 2.5" stroke="url(#lys-g2)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M4 9 Q9 3.5 16 4" stroke="rgba(255,255,255,0.7)" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </svg>
  )
}
