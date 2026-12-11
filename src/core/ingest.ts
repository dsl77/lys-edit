import type { FileEntry } from './desktop'
import type { AssetMeta } from './types'

/**
 * Ingestão profissional (desktop): ao importar de um cartão, copia para a pasta de trabalho
 * e para um backup, conferindo cada cópia; pastas observadas entram sozinhas no catálogo.
 */
export interface IngestSettings {
  /** Pasta de trabalho: as fotos são copiadas para cá e o catálogo aponta para a cópia. */
  copyTo?: string
  /** Segunda cópia de segurança (outro disco, de preferência). */
  backupTo?: string
  /** Modelo da subpasta: {data} (AAAA-MM-DD da captura), {ensaio}. Vazio = direto na pasta. */
  subfolder: string
  /** Nome do ensaio usado em {ensaio}. */
  shoot: string
  /** Pastas observadas: o que aparecer nelas é importado sozinho. */
  watch: string[]
}

export const DEFAULT_INGEST: IngestSettings = { subfolder: '{data} {ensaio}', shoot: '', watch: [] }

const KEY = 'lys:ingestao'

export function loadIngest(): IngestSettings {
  try {
    return { ...DEFAULT_INGEST, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { ...DEFAULT_INGEST }
  }
}

export function saveIngest(s: IngestSettings) {
  localStorage.setItem(KEY, JSON.stringify(s))
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Monta a subpasta a partir do modelo; partes vazias somem e nada sai da pasta escolhida. */
export function subfolderFor(template: string, capturedAt: number, shoot: string): string {
  const d = new Date(capturedAt)
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return template
    .replaceAll('{data}', date)
    .replaceAll('{ensaio}', shoot.trim())
    .replace(/[<>:"|?*]/g, '')
    .split(/[\\/]/)
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter((p) => p && p !== '.' && p !== '..')
    .join('/')
}

/**
 * Reconecta fotos movidas: procura cada arquivo sumido entre os encontrados pelo mesmo
 * nome e tamanho. Só aceita quando há exatamente um candidato, para não trocar fotos.
 */
export function matchMoved(missing: AssetMeta[], found: FileEntry[]): Map<string, string> {
  const byKey = new Map<string, FileEntry[]>()
  for (const f of found) {
    const k = `${f.name.toLowerCase()}|${f.size}`
    byKey.set(k, [...(byKey.get(k) ?? []), f])
  }
  const out = new Map<string, string>()
  for (const a of missing) {
    const c = byKey.get(`${a.name.toLowerCase()}|${a.size}`)
    if (c?.length === 1) out.set(a.id, c[0].path)
  }
  return out
}

/** Arquivos das pastas observadas que ainda não estão no catálogo nem foram recusados. */
export function newInWatch(found: FileEntry[], assets: AssetMeta[], ignored: Set<string>): FileEntry[] {
  const known = new Set(assets.flatMap((a) => [a.path, a.sourcePath].filter(Boolean) as string[]))
  return found.filter((f) => !known.has(f.path) && !ignored.has(f.path))
}
