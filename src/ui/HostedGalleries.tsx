import { Copy, FolderOpen, Power, Radio, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { galleryPublish, galleryServe, galleryStop, galleryUnpublish, pickFolder, type ServeInfo } from '../core/desktop'
import { galleryUrl, loadHosted, loadPort, newToken, saveHosted, savePort, type HostedGallery } from '../core/galleryHost'

/** O servidor fica ligado enquanto o programa estiver aberto (até o fotógrafo desligar). */
let serving: ServeInfo | undefined

export function addHosted(dir: string, title: string): HostedGallery {
  const list = loadHosted()
  const old = list.find((g) => g.dir === dir)
  const g = old ? { ...old, title } : { token: newToken(), dir, title, at: Date.now() }
  saveHosted([g, ...list.filter((x) => x.dir !== dir)])
  if (serving) void galleryPublish(g.token, g.dir).catch(() => {})
  return g
}

/**
 * Galeria neste computador: o próprio programa entrega a galeria ao cliente por um link,
 * sem hospedagem. O servidor só liga quando o fotógrafo pede e desliga ao fechar o programa.
 */
export function HostedGalleries({ notify, version }: { notify: (m: string) => void; version: number }) {
  const [list, setList] = useState<HostedGallery[]>(loadHosted)
  const [seen, setSeen] = useState(version)
  if (seen !== version) {
    setSeen(version)
    setList(loadHosted())
  }
  const [info, setInfo] = useState<ServeInfo | undefined>(serving)
  const [port, setPort] = useState(loadPort)
  const [busy, setBusy] = useState(false)

  const keep = (next: HostedGallery[]) => {
    setList(next)
    saveHosted(next)
  }
  const start = async () => {
    setBusy(true)
    try {
      for (const g of list) await galleryPublish(g.token, g.dir).catch(() => notify(`A pasta da galeria "${g.title}" não foi encontrada.`))
      const i = await galleryServe(port)
      serving = i
      setInfo(i)
      savePort(port)
      notify('Galeria no ar neste computador. Mande o link ao cliente; o computador precisa ficar ligado com o NORVA Pro aberto.')
    } catch (e) {
      notify(`Não foi possível ligar a galeria: ${(e as Error).message ?? e}`)
    } finally {
      setBusy(false)
    }
  }
  const stop = async () => {
    await galleryStop()
    serving = undefined
    setInfo(undefined)
    notify('Galeria desligada. Os links param de funcionar até você ligar de novo.')
  }
  const publishFolder = async () => {
    const dir = await pickFolder('Pasta de uma galeria já criada (com index.html)')
    if (!dir) return
    try {
      if (serving) await galleryPublish('verificar00', dir).then(() => galleryUnpublish('verificar00'))
      const g = addHosted(dir, dir.split(/[\\/]/).filter(Boolean).pop() ?? 'Galeria')
      setList(loadHosted())
      notify(`Galeria "${g.title}" adicionada.`)
    } catch (e) {
      notify(String((e as Error).message ?? e))
    }
  }
  const remove = async (g: HostedGallery) => {
    await galleryUnpublish(g.token).catch(() => {})
    keep(list.filter((x) => x.token !== g.token))
  }
  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(
      () => notify('Link copiado.'),
      () => notify(url),
    )
  const host = info?.hosts[0]

  return (
    <div className="hosted">
      <h4>
        <Radio size={13} /> Galeria neste computador
      </h4>
      <p className="quiet" style={{ margin: 0 }}>
        Sem hospedagem: o NORVA Pro entrega a galeria por um link e recebe a seleção do cliente sozinho. Na mesma rede (Wi-Fi do estúdio), o link funciona direto. Para clientes fora, libere a porta no roteador.
      </p>
      <div className="row">
        {info ? (
          <button className="btn small" aria-label="Desligar galeria neste computador" onClick={stop}>
            <Power size={13} /> Desligar
          </button>
        ) : (
          <>
            <label className="row quiet" style={{ gap: 6 }}>
              Porta
              <input type="number" min={1024} max={65535} value={port} aria-label="Porta da galeria" style={{ width: 90 }} onChange={(e) => setPort(Math.max(1024, Math.min(65535, Number(e.target.value) || 8765)))} />
            </label>
            <button className="btn small primary" aria-label="Ligar galeria neste computador" disabled={busy || !list.length} onClick={start}>
              <Power size={13} /> Ligar
            </button>
          </>
        )}
        <button className="btn small" aria-label="Adicionar galeria já criada" onClick={publishFolder}>
          <FolderOpen size={13} /> Adicionar galeria já criada
        </button>
        <span className={`pill ${info ? '' : 'off'}`}>{info ? `No ar na porta ${info.port}` : 'Desligada'}</span>
      </div>
      {list.length === 0 && <div className="quiet">Crie uma galeria numa pasta: ela aparece aqui.</div>}
      <div className="hosted-list">
        {list.map((g) => {
          const url = host && info ? galleryUrl(host, info.port, g.token) : undefined
          return (
            <div key={g.token} className="hosted-item">
              <div style={{ minWidth: 0, flex: 1 }}>
                <strong data-no-tr>{g.title}</strong>
                <div className="quiet" data-no-tr style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {url ?? g.dir}
                </div>
              </div>
              {url && (
                <button className="btn small" aria-label="Copiar link da galeria" onClick={() => copy(url)}>
                  <Copy size={13} /> Copiar link
                </button>
              )}
              <button className="btn small" aria-label="Tirar galeria da lista" onClick={() => void remove(g)}>
                <Trash2 size={13} />
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
