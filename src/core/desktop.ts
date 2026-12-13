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
    dir,
    async write(name, data) {
      await invoke('write_export', new Uint8Array(await data.arrayBuffer()), {
        headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(name) },
      })
    },
    async close() {},
  }
}

/** Copia para `dir/subdir` e confere o SHA-256 da cópia; devolve o caminho final. */
export async function copyVerified(src: string, dir: string, subdir: string, sha256: string): Promise<string> {
  const r = await (await core()).invoke<{ path: string }>('copy_verified', { src, dir, subdir, sha256 })
  return r.path
}

export async function pickFolder(title: string): Promise<string | undefined> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const r = await open({ directory: true, title })
  return typeof r === 'string' ? r : undefined
}

/** Liga o observador nativo nas pastas (eventos do sistema, sem varrer o disco). Devolve quantas ficaram ativas. */
export async function watchFolders(paths: string[]): Promise<number> {
  return (await core()).invoke<number>('watch_folders', { paths })
}

/** Fotos novas que apareceram nas pastas observadas; `rescan` quando o sistema perdeu avisos. */
export async function onWatchEvents(onPaths: (paths: string[]) => void, onRescan: () => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event')
  const a = await listen<string[]>('lys://novas-fotos', (e) => onPaths(e.payload))
  const b = await listen('lys://rever-pastas', () => onRescan())
  return () => {
    a()
    b()
  }
}

// ---- Tethering (câmera Canon/Sony por USB) ----

export interface CameraItem {
  id: string
  name: string
}

export type CameraEvent =
  | { kind: 'conectada'; model: string; brand: string }
  | { kind: 'foto'; path: string; name: string }
  | { kind: 'aviso'; message: string }
  | { kind: 'fim'; error?: string | null }

export async function cameraList(): Promise<CameraItem[]> {
  return (await core()).invoke<CameraItem[]>('camera_list')
}
export async function cameraStart(id: string, dir: string, pcOnly: boolean): Promise<void> {
  await (await core()).invoke('camera_start', { id, dir, pcOnly })
}
export async function cameraShoot(): Promise<void> {
  await (await core()).invoke('camera_shoot')
}
export async function cameraStop(): Promise<void> {
  await (await core()).invoke('camera_stop')
}
export async function onCameraEvents(cb: (e: CameraEvent) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event')
  return listen<CameraEvent>('lys://camera', (e) => cb(e.payload))
}

/** Abre a pasta no Explorer/Finder. */
export async function openFolder(path: string): Promise<void> {
  await (await core()).invoke('open_folder', { path })
}

/** Perfil "Adobe Standard" desta câmera, se o Lightroom ou o Camera Raw estiverem instalados. */
export async function findAdobeProfile(make: string, model: string): Promise<ArrayBuffer | undefined> {
  const r = await (await core()).invoke<ArrayBuffer | Uint8Array>('find_adobe_profile', { make, model })
  const buf = r instanceof Uint8Array ? r.buffer.slice(r.byteOffset, r.byteOffset + r.byteLength) : r
  return buf && buf.byteLength > 0 ? (buf as ArrayBuffer) : undefined
}

export interface LrCatalogData {
  images: { path: string; rating: number; pick: number; develop?: string | null; collections: string[] }[]
  collections: string[]
}

/** Escolhe um catálogo do Lightroom Classic (.lrcat). */
export async function pickLrcat(): Promise<string | undefined> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const r = await open({ multiple: false, title: 'Escolha o catálogo do Lightroom', filters: [{ name: 'Catálogo do Lightroom', extensions: ['lrcat'] }] })
  return typeof r === 'string' ? r : undefined
}

/** Lê o catálogo só para consulta (nada é gravado nele nem ao lado dele). */
export async function readLrcat(path: string): Promise<LrCatalogData> {
  return (await core()).invoke<LrCatalogData>('lrcat_read', { path })
}

/** Manda os arquivos para a Lixeira do sistema (recuperáveis). Devolve quantos foram. */
export async function trashPhotos(paths: string[]): Promise<number> {
  return (await core()).invoke<number>('trash_photos', { paths })
}

/** Galeria do cliente servida por este computador. */
export interface ServeInfo {
  port: number
  hosts: string[]
}
export async function galleryServe(port: number): Promise<ServeInfo> {
  return (await core()).invoke<ServeInfo>('gallery_serve', { port })
}
export async function galleryStop(): Promise<void> {
  await (await core()).invoke('gallery_stop')
}
export async function galleryPublish(token: string, dir: string): Promise<void> {
  await (await core()).invoke('gallery_publish', { token, dir })
}
export async function galleryUnpublish(token: string): Promise<void> {
  await (await core()).invoke('gallery_unpublish', { token })
}
/** Seleções enviadas pelos clientes direto da galeria. */
export async function onGallerySelection(cb: (e: { token: string; body: string }) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event')
  return listen<{ token: string; body: string }>('lys://galeria-selecao', (e) => cb(e.payload))
}
