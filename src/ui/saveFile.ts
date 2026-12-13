import { isDesktop } from '../core/desktop'

/**
 * Salva um arquivo para o usuário: no desktop, escolhe a pasta e grava (sem sobrescrever);
 * no navegador, baixa. Devolve onde ficou (desktop) ou o nome.
 */
export async function saveFile(blob: Blob, name: string, title = 'Onde salvar'): Promise<string | undefined> {
  if (isDesktop()) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const dir = await open({ directory: true, title })
    if (!dir || Array.isArray(dir)) return undefined
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('write_export', new Uint8Array(await blob.arrayBuffer()), {
      headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(name) },
    })
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return name
}
