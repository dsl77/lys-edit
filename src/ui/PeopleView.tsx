import { ArrowLeft, Check, Globe, Loader2, ScanFace, Square, Trash2, Users, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CatalogApi } from '../App'
import { findPeopleSignatures, needsPeople } from '../core/catalog'
import {
  excludeFace,
  groupPeople,
  loadBook,
  mergeGroups,
  nameGroup,
  removePerson,
  saveBook,
  STRICTNESS,
  type FaceRef,
  type PeopleBook,
  type PersonGroup,
  type Strictness,
} from '../core/people'
import type { AssetMeta } from '../core/types'
import { useThumb } from './useThumb'

const newId = () => crypto.randomUUID()

export const loadStrictness = (): Strictness => {
  const v = localStorage.getItem('lys:pessoas-rigor')
  return v && v in STRICTNESS ? (v as Strictness) : 'normal'
}

/** Recorte quadrado do rosto, tirado da miniatura que o catálogo já guarda. */
export function FaceCrop({ face, asset, size }: { face?: FaceRef; asset?: AssetMeta; size: number }) {
  const url = useThumb(face?.assetId)
  if (!face || !asset) {
    return (
      <div className="face-crop empty" style={{ width: size, height: size }}>
        <Users size={size * 0.4} />
      </div>
    )
  }
  const W = asset.width || 1
  const H = asset.height || 1
  const [x, y, w, h] = face.box
  const side = Math.max(w * W, h * H) * 1.45
  const cx = (x + w / 2) * W
  const cy = (y + h / 2) * H
  return (
    <div className="face-crop" style={{ width: size, height: size }}>
      {url && (
        <img
          src={url}
          alt=""
          loading="lazy"
          style={{
            width: `${(W / side) * 100}%`,
            height: `${(H / side) * 100}%`,
            left: `${(-(cx - side / 2) / side) * 100}%`,
            top: `${(-(cy - side / 2) / side) * 100}%`,
          }}
        />
      )}
    </div>
  )
}

export function PeopleView({ api }: { api: CatalogApi }) {
  const { assets, update, setSelection, setActiveId, go, notify } = api
  const [book, setBookState] = useState<PeopleBook>()
  const [strictness, setStrictnessState] = useState<Strictness>(loadStrictness)
  const [showSingles, setShowSingles] = useState(() => localStorage.getItem('lys:pessoas-unicas') === '1')
  const [openId, setOpenId] = useState<string>()
  const [progress, setProgress] = useState<[number, number]>()
  const stopRef = useRef(false)

  useEffect(() => {
    void loadBook().then(setBookState)
  }, [])
  const setBook = (b: PeopleBook) => {
    setBookState(b)
    void saveBook(b)
  }
  const setStrictness = (s: Strictness) => {
    setStrictnessState(s)
    localStorage.setItem('lys:pessoas-rigor', s)
  }

  const byId = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets])
  const groups = useMemo(() => (book ? groupPeople(assets, book, strictness) : []), [assets, book, strictness])
  const visible = groups.filter((g) => !!g.name || showSingles || g.photos.length > 1)
  const hidden = groups.length - visible.length
  const pending = assets.filter(needsPeople).length
  const open = groups.find((g) => g.id === openId)

  const run = async () => {
    stopRef.current = false
    setProgress([0, pending])
    const { done, failed } = await findPeopleSignatures(assets, update, (d, t) => setProgress([d, t]), () => stopRef.current)
    setProgress(undefined)
    if (failed) notify('A identificação de pessoas não pôde rodar neste aparelho.')
    else notify(stopRef.current ? `Busca interrompida depois de ${done} fotos.` : `Pessoas procuradas em ${done} ${done === 1 ? 'foto' : 'fotos'}.`)
  }

  const rename = (g: PersonGroup, name: string) => {
    if (!book || name.trim() === (g.name ?? '')) return
    const next = nameGroup(book, g, name, newId)
    setBook(next)
    const p = next.people.find((x) => x.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase())
    if (p) setOpenId(p.id)
    else setOpenId(undefined)
  }

  const selectPhotos = (g: PersonGroup) => {
    setSelection(new Set(g.photos))
    setActiveId(g.photos[0])
    go('selecionar')
    notify(g.photos.length === 1 ? '1 foto selecionada.' : `${g.photos.length} fotos selecionadas.`)
  }

  const galleryFor = (g: PersonGroup) => {
    localStorage.setItem('lys:lote-pessoa', g.id)
    localStorage.setItem('lys:lote-escopo', 'pessoa')
    localStorage.setItem('lys:lote-aba', 'galeria')
    go('lote')
  }

  const label = (g: PersonGroup) => g.name || 'Sem nome'

  return (
    <div className="workspace batch people">
      <aside className="glass panel batch-side" aria-label="Pessoas na sessão">
        <h2>
          <Users size={16} /> Pessoas
        </h2>
        <div className="batch-count">
          <b>{visible.length}</b>
          <span>{visible.length === 1 ? 'pessoa encontrada' : 'pessoas encontradas'}</span>
        </div>
        {progress ? (
          <div className="people-run" role="status">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span>
                <Loader2 size={14} className="spin" /> {`Procurando pessoas… ${progress[0]} de ${progress[1]}`}
              </span>
            </div>
            <div className="progress" role="progressbar" aria-label="Andamento da busca" aria-valuenow={progress[0]} aria-valuemin={0} aria-valuemax={progress[1]}>
              <div style={{ width: `${(progress[0] / Math.max(1, progress[1])) * 100}%` }} />
            </div>
            <button className="btn wide" onClick={() => (stopRef.current = true)}>
              <Square size={14} /> Parar busca
            </button>
          </div>
        ) : (
          <>
            <button className="btn primary wide" onClick={run} disabled={!pending}>
              <ScanFace size={16} /> Encontrar pessoas
            </button>
            <div className="quiet">
              {pending
                ? `${pending} ${pending === 1 ? 'foto ainda não analisada' : 'fotos ainda não analisadas'}.`
                : assets.length
                  ? 'Todas as fotos já foram analisadas.'
                  : 'Importe fotos para começar.'}
            </div>
          </>
        )}
        <div className="divider" />
        <div className="field">
          <label htmlFor="people-strict">Agrupamento</label>
          <select id="people-strict" value={strictness} onChange={(e) => setStrictness(e.target.value as Strictness)}>
            <option value="solto">Solto (junta mais)</option>
            <option value="normal">Normal</option>
            <option value="rigoroso">Rigoroso (separa mais)</option>
          </select>
        </div>
        <label className="row quiet">
          <input
            type="checkbox"
            checked={showSingles}
            onChange={(e) => {
              setShowSingles(e.target.checked)
              localStorage.setItem('lys:pessoas-unicas', e.target.checked ? '1' : '0')
            }}
          />
          Mostrar quem aparece em uma foto só
        </label>
        {hidden > 0 && !showSingles && <div className="quiet">{hidden === 1 ? '1 rosto avulso escondido.' : `${hidden} rostos avulsos escondidos.`}</div>}
        <div className="divider" />
        <div className="quiet">Tudo roda neste computador: nenhuma foto ou rosto sai da máquina. Dê nome a quem importa (noivos, padrinhos, família) para criar galerias por convidado.</div>
      </aside>

      <main className="glass main panel people-main">
        {!book ? (
          <div className="empty">Abrindo…</div>
        ) : open ? (
          <PersonDetail
            group={open}
            groups={groups}
            byId={byId}
            label={label}
            onBack={() => setOpenId(undefined)}
            onRename={(n) => rename(open, n)}
            onSelect={() => selectPhotos(open)}
            onGallery={() => galleryFor(open)}
            onMerge={(into) => {
              const target = groups.find((g) => g.id === into)
              if (!target) return
              const next = mergeGroups(book, open, target, newId)
              setBook(next)
              setOpenId(next.people.some((p) => p.id === target.id) ? target.id : next.assign[target.faces[0]?.key] ?? undefined)
              notify('Pessoas juntadas num grupo só.')
            }}
            onForget={() => {
              setBook(removePerson(book, open.id))
              setOpenId(undefined)
            }}
            onExclude={(key) => setBook(excludeFace(book, key))}
          />
        ) : visible.length ? (
          <div className="people-grid">
            {visible.map((g) => (
              <button key={g.id} className="person-card" aria-label={g.name || 'Pessoa sem nome'} onClick={() => setOpenId(g.id)}>
                <FaceCrop face={g.cover} asset={g.cover && byId.get(g.cover.assetId)} size={104} />
                <strong className={g.name ? '' : 'quiet'}>{label(g)}</strong>
                <span className="quiet">
                  {g.photos.length} {g.photos.length === 1 ? 'foto' : 'fotos'}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty people-empty">
            <ScanFace size={40} />
            <strong>Nenhuma pessoa ainda</strong>
            <span className="quiet">Clique em Encontrar pessoas para o NORVA Pro reconhecer quem aparece nas fotos e separar por convidado.</span>
          </div>
        )}
      </main>
    </div>
  )
}

function PersonDetail(props: {
  group: PersonGroup
  groups: PersonGroup[]
  byId: Map<string, AssetMeta>
  label: (g: PersonGroup) => string
  onBack: () => void
  onRename: (name: string) => void
  onSelect: () => void
  onGallery: () => void
  onMerge: (into: string) => void
  onForget: () => void
  onExclude: (key: string) => void
}) {
  const { group: g, groups, byId, label } = props
  const [name, setName] = useState(g.name ?? '')
  useEffect(() => setName(g.name ?? ''), [g.id, g.name])
  const others = groups.filter((o) => o.id !== g.id && (o.name || o.photos.length > 0))
  const faces = [...g.faces].sort((a, b) => b.box[2] - a.box[2])
  return (
    <div className="people-detail">
      <div className="row people-head">
        <button className="btn small" onClick={props.onBack}>
          <ArrowLeft size={16} /> Todas as pessoas
        </button>
      </div>
      <div className="person-top">
        <FaceCrop face={g.cover} asset={g.cover && byId.get(g.cover.assetId)} size={132} />
        <div className="person-info">
          <div className="field">
            <label htmlFor="person-name">Nome da pessoa</label>
            <input
              id="person-name"
              type="text"
              value={name}
              placeholder="Ex.: Ana (noiva)"
              onChange={(e) => setName(e.target.value)}
              onBlur={() => props.onRename(name)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </div>
          <div className="quiet">{g.photos.length === 1 ? 'Aparece em 1 foto.' : `Aparece em ${g.photos.length} fotos.`}</div>
          <div className="row">
            <button className="btn primary" onClick={props.onSelect} disabled={!g.photos.length}>
              <Check size={16} /> Selecionar estas fotos
            </button>
            <button className="btn" onClick={props.onGallery} disabled={!g.name || !g.photos.length}>
              <Globe size={16} /> Galeria desta pessoa
            </button>
            {g.name && (
              <button className="btn small" onClick={props.onForget}>
                <Trash2 size={16} /> Esquecer esta pessoa
              </button>
            )}
          </div>
          {others.length > 0 && (
            <div className="field">
              <label htmlFor="person-merge">Juntar com</label>
              <select
                id="person-merge"
                value=""
                onChange={(e) => {
                  if (e.target.value) props.onMerge(e.target.value)
                }}
              >
                <option value="">É a mesma pessoa que…</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {`${label(o)} (${o.photos.length})`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>
      <div className="divider" />
      <h3 className="quiet">Rostos reconhecidos</h3>
      <div className="face-tiles">
        {faces.map((f) => (
          <div key={f.key} className="face-tile">
            <FaceCrop face={f} asset={byId.get(f.assetId)} size={96} />
            <button className="face-x" aria-label="Não é esta pessoa" onClick={() => props.onExclude(f.key)}>
              <X size={12} strokeWidth={3} />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
