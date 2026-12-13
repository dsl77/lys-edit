import { Camera, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { addDcp, listDcp, removeDcp, type StoredDcp } from '../core/catalog'
import { dcpInfo } from '../core/raw'
import { findAdobeProfile, isDesktop } from '../core/desktop'
import type { CameraInfo } from '../core/types'

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** O perfil é desta câmera? Compara o modelo gravado no DCP com o do RAW. */
export function matchesCamera(p: { camera: string }, cam?: CameraInfo) {
  if (!cam) return false
  const a = norm(p.camera)
  const model = norm(cam.model)
  const full = norm(`${cam.make} ${cam.model}`)
  return !!a && (a === model || a === full || a.endsWith(model) || full.endsWith(a))
}

/**
 * Perfil de câmera (DCP) da foto RAW: a cor de partida da revelação, antes de qualquer ajuste.
 * Os perfis ficam no catálogo; nada é gravado fora dele.
 */
export function CameraProfileField({ camera, value, onChange, notify }: { camera?: CameraInfo; value?: string; onChange: (id: string) => void; notify: (m: string) => void }) {
  const [list, setList] = useState<StoredDcp[]>([])
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    void listDcp().then(setList)
  }, [])
  const mine = list.filter((p) => matchesCamera(p, camera))
  const others = list.filter((p) => !matchesCamera(p, camera))
  const current = list.find((p) => p.id === value)

  // "Adobe Padrão": o perfil é da Adobe e não pode vir com o NORVA Pro; no computador com o
  // Lightroom ou o Camera Raw instalados, ele é encontrado e guardado no catálogo uma vez só.
  const adobe = list.find((p) => p.name === 'Adobe Padrão' && matchesCamera(p, camera))
  const useAdobe = async () => {
    if (adobe) return onChange(adobe.id)
    if (!camera) return
    if (!isDesktop()) {
      notify('No navegador, carregue o arquivo "' + camera.model + ' Adobe Standard.dcp" da pasta CameraProfiles da Adobe.')
      input.current?.click()
      return
    }
    try {
      const data = await findAdobeProfile(camera.make, camera.model)
      if (!data) {
        notify(`Perfil Adobe Padrão da ${camera.model} não encontrado. Ele vem com o Lightroom ou o Camera Raw; com eles instalados, tente de novo, ou carregue o .dcp.`)
        return
      }
      await load(new File([data], 'Adobe Padrão.dcp'), 'Adobe Padrão')
    } catch (e) {
      notify(`Não foi possível ler o perfil Adobe Padrão: ${(e as Error).message}`)
    }
  }

  const load = async (file: File, forceName?: string) => {
    try {
      const data = await file.arrayBuffer()
      const info = await dcpInfo(new Uint8Array(data.slice(0)))
      const item: StoredDcp = { id: `${Date.now().toString(36)}-${data.byteLength}`, name: forceName || info.name || file.name.replace(/\.dcp$/i, ''), camera: info.camera, data }
      await addDcp(item)
      setList(await listDcp())
      onChange(item.id)
      if (camera && info.camera && !matchesCamera(item, camera)) notify(`Perfil "${item.name}" carregado. Atenção: ele é da câmera ${info.camera}.`)
      else notify(`Perfil "${item.name}" carregado.`)
    } catch (e) {
      notify(`Não foi possível ler o perfil: ${(e as Error).message}`)
    }
  }

  return (
    <div className="field camera-profile">
      <label htmlFor="cam-profile">
        <Camera size={12} /> Perfil de câmera
      </label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select
          id="cam-profile"
          value={value ?? ''}
          onChange={(e) => {
            if (e.target.value === '__carregar') input.current?.click()
            else if (e.target.value === '__adobe') void useAdobe()
            else onChange(e.target.value)
          }}
        >
          <option value="">Padrão do NORVA Pro</option>
          {!adobe && <option value="__adobe">Adobe Padrão</option>}
          {mine.length > 0 && (
            <optgroup label="Desta câmera">
              {mine.map((p) => (
                <option key={p.id} value={p.id} data-no-tr>
                  {p.name}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Outras câmeras">
              {others.map((p) => (
                <option key={p.id} value={p.id} data-no-tr>
                  {p.name} ({p.camera || '?'})
                </option>
              ))}
            </optgroup>
          )}
          <option value="__carregar">Carregar perfil DCP…</option>
        </select>
        {current && (
          <button
            className="btn small"
            aria-label="Remover perfil de câmera"
            onClick={async () => {
              await removeDcp(current.id)
              setList(await listDcp())
              onChange('')
            }}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept=".dcp"
        hidden
        aria-label="Arquivo do perfil de câmera"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void load(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}
