import type { ExportSink } from './exporter'
import { isDesktop } from './raw'

/**
 * Recursos que só existem no app desktop: o catálogo aponta para as fotos nas pastas
 * do usuário (sem copiar), e a exportação grava direto numa pasta escolhida.
 */
export interface FileEntry {
  path: string
  name: string
  size: number
  modified: number
}

const core = () => import('@tauri-apps/api/core')

export { isDesktop }

export async function scanPaths(paths: string[]): Promise<FileEntry[]> {
  return (await core()).invoke<FileEntry[]>('scan_paths', { paths })
}

export async function readPhoto(path: string): Promise<Blob> {
  const buf = await (await core()).invoke<ArrayBuffer>('read_photo', { path })
  return new Blob([buf])
}

export async function pathsExist(paths: string[]): Promise<boolean[]> {
  if (!paths.length) return []
  return (await core()).invoke<boolean[]>('paths_exist', { paths })
}

export async function pickFolders(): Promise<string[]> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const r = await open({ directory: true, multiple: true, title: 'Escolha as pastas do ensaio' })
  return r ? (Array.isArray(r) ? r : [r]) : []
}

export async function pickPhotos(): Promise<string[]> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const r = await open({
    multiple: true,
    title: 'Escolha as fotos',
    filters: [{ name: 'Fotos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'dng', 'orf', 'rw2', 'pef', 'srw', 'iiq', '3fr', 'rwl'] }],
  })
  return r ? (Array.isArray(r) ? r : [r]) : []
}

/** Arrastar arquivos e pastas para a janela: no desktop chegam os caminhos, não cópias. */
export async function onDropPaths(handler: (paths: string[]) => void, onOver: (over: boolean) => void): Promise<() => void> {
  const { getCurrentWebview } = await import('@tauri-apps/api/webview')
  return getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload
    if (p.type === 'over' || p.type === 'enter') onOver(true)
    else if (p.type === 'leave') onOver(false)
    else if (p.type === 'drop') {
      onOver(false)
      handler(p.paths)
    }
  })
}

const nameOf = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? dir

/** Exportação direto numa pasta do disco (nunca sobrescreve: cria nome-2, nome-3...). */
export async function desktopFolderSink(): Promise<ExportSink | undefined> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const dir = await open({ directory: true, title: 'Pasta de destino da exportação' })
  if (!dir || Array.isArray(dir)) return undefined
  const { invoke } = await core()
  return {
    label: `pasta "${nameOf(dir)}"`,
    async write(name, data) {
      await invoke('write_export', new Uint8Array(await data.arrayBuffer()), {
        headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(name) },
      })
    },
    async close() {},
  }
}
