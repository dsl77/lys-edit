/** Galerias publicadas neste computador (só a lista; as fotos ficam na pasta exportada). */
export interface HostedGallery {
  token: string
  dir: string
  title: string
  at: number
}

const KEY = 'lys:galerias-no-ar'
const PORT_KEY = 'lys:galeria-porta'

export function loadHosted(): HostedGallery[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
export function saveHosted(list: HostedGallery[]) {
  localStorage.setItem(KEY, JSON.stringify(list))
}
export const loadPort = () => Number(localStorage.getItem(PORT_KEY)) || 8765
export const savePort = (p: number) => localStorage.setItem(PORT_KEY, String(p))

/** Código aleatório do endereço da galeria (difícil de adivinhar). */
export function newToken(): string {
  const a = new Uint8Array(12)
  crypto.getRandomValues(a)
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return [...a].map((b) => abc[b % abc.length]).join('')
}

export const galleryUrl = (host: string, port: number, token: string) => `http://${host}:${port}/g/${token}/`
