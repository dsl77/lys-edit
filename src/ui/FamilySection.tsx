import { Eye, EyeOff, Undo2, Users } from 'lucide-react'
import { useState } from 'react'
import { eyesClosed, MAX_SWAPS, swapCandidates } from '../core/family'
import type { FaceInfo } from '../core/faceTypes'
import type { Adjustments, AssetMeta } from '../core/types'
import { useThumb } from './useThumb'

/** Recorte do rosto a partir da miniatura (sem decodificar a foto de novo). */
function FaceCrop({ assetId, face, size = 64 }: { assetId: string; face: FaceInfo; size?: number }) {
  const url = useThumb(assetId)
  const [x, y, w, h] = face.box
  const pad = 0.25
  const bx = Math.max(0, x - w * pad), by = Math.max(0, y - h * pad)
  const bw = Math.min(1 - bx, w * (1 + 2 * pad)), bh = Math.min(1 - by, h * (1 + 2 * pad))
  return (
    <span
      className="face-crop"
      style={{
        width: size,
        height: size,
        backgroundImage: url ? `url(${url})` : undefined,
        backgroundSize: `${100 / bw}% ${100 / bh}%`,
        backgroundPosition: `${bw < 1 ? (bx / (1 - bw)) * 100 : 0}% ${bh < 1 ? (by / (1 - bh)) * 100 : 0}%`,
      }}
    />
  )
}

/**
 * Fotografia de família (fotos de grupo): cada rosto da foto, com a escolha de retocar ou não
 * e, se estiver de olhos fechados, a troca pelos olhos abertos da mesma pessoa em outra foto.
 */
export function FamilySection({ adj, asset, assets, change }: { adj: Adjustments; asset: AssetMeta; assets: AssetMeta[]; change: (label: string, patch: Partial<Adjustments>) => void }) {
  const faces = asset.faces ?? []
  const skip = adj.faceSkip ?? []
  const swaps = adj.faceSwaps ?? []
  const [picking, setPicking] = useState<number>()
  if (faces.length < 2 && !swaps.length && !faces.some(eyesClosed)) return null
  const cands = picking !== undefined ? swapCandidates(assets, asset, picking) : []
  return (
    <details className="section" open>
      <summary>
        <h2>
          <Users size={16} /> Fotografia de família
        </h2>
      </summary>
      <div className="quiet">Escolha quem recebe o retoque de pele e troque olhos fechados pelos olhos abertos da mesma pessoa em outra foto da sequência.</div>
      <div className="family-faces">
        {faces.map((f, i) => {
          const off = skip.includes(i)
          const sw = swaps.find((s) => s.face === i)
          const closed = eyesClosed(f)
          return (
            <div key={i} className={`family-face ${off ? 'off' : ''}`}>
              <FaceCrop assetId={asset.id} face={f} />
              <span className="quiet" data-no-tr>
                {i + 1}
              </span>
              <button
                className="btn small"
                aria-pressed={!off}
                aria-label={`Retocar rosto ${i + 1}`}
                onClick={() => change(off ? `Rosto ${i + 1}: retocar` : `Rosto ${i + 1}: sem retoque`, { faceSkip: off ? skip.filter((k) => k !== i) : [...skip, i] })}
              >
                {off ? <EyeOff size={13} /> : <Eye size={13} />} {off ? 'Sem retoque' : 'Retocar'}
              </button>
              {sw ? (
                <button className="btn small" aria-label={`Desfazer troca de olhos do rosto ${i + 1}`} onClick={() => change(`Rosto ${i + 1}: olhos originais`, { faceSwaps: swaps.filter((s) => s.face !== i) })}>
                  <Undo2 size={13} /> Olhos originais
                </button>
              ) : (
                (closed || picking === i) && (
                  <button
                    className="btn small"
                    aria-pressed={picking === i}
                    aria-label={`Abrir olhos do rosto ${i + 1}`}
                    disabled={swaps.length >= MAX_SWAPS}
                    onClick={() => setPicking(picking === i ? undefined : i)}
                  >
                    <Eye size={13} /> Abrir olhos
                  </button>
                )
              )}
            </div>
          )
        })}
      </div>
      {picking !== undefined && (
        <div className="family-pick">
          {cands.length ? (
            <>
              <div className="quiet">Olhos abertos desta pessoa em outras fotos. Escolha um:</div>
              <div className="row">
                {cands.map((c) => (
                  <button
                    key={`${c.asset.id}:${c.face}`}
                    className="family-cand"
                    aria-label={`Usar olhos da foto ${c.asset.name}`}
                    onClick={() => {
                      change(`Rosto ${picking + 1}: olhos de ${c.asset.name}`, { faceSwaps: [...swaps.filter((s) => s.face !== picking), { face: picking, from: c.asset.id, fromFace: c.face }] })
                      setPicking(undefined)
                    }}
                  >
                    <FaceCrop assetId={c.asset.id} face={c.asset.faces![c.face]} size={72} />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="quiet">Não achei esta pessoa de olhos abertos nas fotos tiradas até 5 minutos antes ou depois. Confira se as outras fotos já foram analisadas (Selecionar, IA).</div>
          )}
        </div>
      )}
    </details>
  )
}
