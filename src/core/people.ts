import { createStore, get, set } from 'idb-keyval'
import { decodeSig } from './faceAlign'
import type { AssetMeta } from './types'

/**
 * Pessoas: agrupa os rostos do catálogo por semelhança, tudo na máquina. Os nomes e as correções
 * do fotógrafo ficam num caderno pequeno no IndexedDB; os grupos são recalculados na memória.
 */

export interface Person {
  id: string
  name: string
}

export interface PeopleBook {
  people: Person[]
  /** Rosto (`idDaFoto:índice`) → id da pessoa, ou '-' para "não agrupar este rosto". */
  assign: Record<string, string>
}

export interface FaceRef {
  key: string
  assetId: string
  index: number
  box: [number, number, number, number]
}

export interface PersonGroup {
  /** Id da pessoa com nome, ou `auto:<rosto>` para um grupo ainda sem nome. */
  id: string
  name?: string
  faces: FaceRef[]
  /** Fotos em que a pessoa aparece (sem repetir), na ordem do catálogo. */
  photos: string[]
  cover: FaceRef
}

/** Quão parecidos dois rostos precisam ser para ficarem juntos (cosseno entre assinaturas). */
export const STRICTNESS = {
  solto: 0.34,
  normal: 0.4,
  rigoroso: 0.48,
} as const
export type Strictness = keyof typeof STRICTNESS

export const faceKey = (assetId: string, index: number) => `${assetId}:${index}`

const store = createStore('lys-edit', 'catalogo')
const BOOK_KEY = 'pessoas'

export async function loadBook(): Promise<PeopleBook> {
  const b = await get<PeopleBook>(BOOK_KEY, store)
  return { people: b?.people ?? [], assign: b?.assign ?? {} }
}

export async function saveBook(book: PeopleBook) {
  await set(BOOK_KEY, book, store)
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

interface Cluster {
  id: string
  name?: string
  fixed: boolean
  sum: Float32Array
  centroid: Float32Array
  faces: FaceRef[]
  assets: Set<string>
}

function refresh(c: Cluster) {
  let n = 0
  for (let i = 0; i < c.sum.length; i++) n += c.sum[i] * c.sum[i]
  n = Math.sqrt(n) || 1
  for (let i = 0; i < c.sum.length; i++) c.centroid[i] = c.sum[i] / n
}

function add(c: Cluster, f: FaceRef, v: Float32Array) {
  c.faces.push(f)
  c.assets.add(f.assetId)
  for (let i = 0; i < v.length; i++) c.sum[i] += v[i]
  refresh(c)
}

/**
 * Agrupa os rostos por pessoa. Rostos com dono definido pelo fotógrafo ficam com ele; os demais
 * entram no grupo mais parecido (nunca dois rostos da mesma foto na mesma pessoa) ou abrem um
 * grupo novo. No fim, grupos sem nome muito parecidos entre si são unidos.
 */
export function groupPeople(assets: AssetMeta[], book: PeopleBook, strictness: Strictness = 'normal'): PersonGroup[] {
  const limit = STRICTNESS[strictness]
  const byId = new Map(book.people.map((p) => [p.id, p]))
  const clusters: Cluster[] = []
  const named = new Map<string, Cluster>()
  const make = (id: string, name: string | undefined, fixed: boolean, dim: number): Cluster => ({
    id,
    name,
    fixed,
    sum: new Float32Array(dim),
    centroid: new Float32Array(dim),
    faces: [],
    assets: new Set(),
  })
  const free: { ref: FaceRef; v: Float32Array; q: number }[] = []
  for (const a of assets) {
    a.faces?.forEach((f, index) => {
      const v = f.sig ? decodeSig(f.sig) : undefined
      if (!v) return
      const key = faceKey(a.id, index)
      const ref: FaceRef = { key, assetId: a.id, index, box: f.box }
      const owner = book.assign[key]
      if (owner === '-') return
      const person = owner ? byId.get(owner) : undefined
      if (person) {
        let c = named.get(person.id)
        if (!c) {
          c = make(person.id, person.name, true, v.length)
          named.set(person.id, c)
          clusters.push(c)
        }
        add(c, ref, v)
      } else {
        // Rostos maiores e mais nítidos primeiro: eles definem melhor cada grupo.
        free.push({ ref, v, q: f.box[2] * (0.5 + (f.sharpness ?? 50) / 100) })
      }
    })
  }
  free.sort((x, y) => y.q - x.q)
  for (const { ref, v } of free) {
    let best: Cluster | undefined
    let bestScore: number = limit
    for (const c of clusters) {
      if (c.assets.has(ref.assetId)) continue
      const s = dot(c.centroid, v)
      if (s >= bestScore) {
        bestScore = s
        best = c
      }
    }
    if (!best) {
      best = make(`auto:${ref.key}`, undefined, false, v.length)
      clusters.push(best)
    }
    add(best, ref, v)
  }
  // Une grupos sem nome que ficaram parecidos depois de crescer (ou que cabem numa pessoa com nome).
  for (let i = clusters.length - 1; i >= 0; i--) {
    const c = clusters[i]
    if (c.fixed) continue
    let target: Cluster | undefined
    let bestScore: number = limit + 0.05
    for (let j = 0; j < i; j++) {
      const o = clusters[j]
      const s = dot(o.centroid, c.centroid)
      if (s < bestScore) continue
      let clash = false
      for (const id of c.assets) if (o.assets.has(id)) clash = true
      if (clash) continue
      bestScore = s
      target = o
    }
    if (target) {
      for (const f of c.faces) {
        target.faces.push(f)
        target.assets.add(f.assetId)
      }
      for (let k = 0; k < c.sum.length; k++) target.sum[k] += c.sum[k]
      refresh(target)
      clusters.splice(i, 1)
    }
  }
  // Pessoas com nome mas sem nenhum rosto ainda também aparecem (para o fotógrafo ver o nome).
  for (const p of book.people) if (!named.has(p.id) && !clusters.some((c) => c.id === p.id)) clusters.push(make(p.id, p.name, true, 128))
  const order = new Map(assets.map((a, i) => [a.id, i]))
  return clusters
    .map((c) => {
      const cover = [...c.faces].sort((x, y) => y.box[2] - x.box[2])[0]
      return {
        id: c.id,
        name: c.name,
        faces: c.faces,
        photos: [...c.assets].sort((x, y) => (order.get(x) ?? 0) - (order.get(y) ?? 0)),
        cover,
      }
    })
    .filter((g) => g.name || g.faces.length)
    .sort((x, y) => Number(!!y.name) - Number(!!x.name) || y.photos.length - x.photos.length)
}

/** Dá nome a um grupo: cria (ou reaproveita) a pessoa e fixa todos os rostos do grupo nela. */
export function nameGroup(book: PeopleBook, group: PersonGroup, name: string, newId: () => string): PeopleBook {
  const clean = name.trim()
  const people = [...book.people]
  let person = people.find((p) => p.id === group.id)
  if (!clean && person) return removePerson(book, person.id)
  if (!clean) return book
  // Mesmo nome de outra pessoa: junta as duas.
  const same = people.find((p) => p.name.trim().toLocaleLowerCase() === clean.toLocaleLowerCase())
  if (same && same.id !== person?.id) person = same
  else if (person) {
    const renamed = { ...person, name: clean }
    people[people.indexOf(person)] = renamed
    person = renamed
  } else people.push((person = { id: newId(), name: clean }))
  const assign = { ...book.assign }
  for (const f of group.faces) assign[f.key] = person.id
  if (group.id !== person.id && book.people.some((p) => p.id === group.id)) {
    for (const [k, v] of Object.entries(assign)) if (v === group.id) assign[k] = person.id
    return { people: people.filter((p) => p.id !== group.id), assign }
  }
  return { people, assign }
}

/** Junta o grupo `from` na pessoa ou grupo `into`. */
export function mergeGroups(book: PeopleBook, from: PersonGroup, into: PersonGroup, newId: () => string): PeopleBook {
  if (from.id === into.id) return book
  let next = book
  let target = into.id
  if (!book.people.some((p) => p.id === into.id)) {
    // Destino ainda sem nome: vira uma pessoa (sem nome visível) para guardar a união.
    target = newId()
    next = { people: [...book.people, { id: target, name: '' }], assign: { ...book.assign } }
    for (const f of into.faces) next.assign[f.key] = target
  } else next = { people: [...book.people], assign: { ...book.assign } }
  for (const f of from.faces) next.assign[f.key] = target
  for (const [k, v] of Object.entries(next.assign)) if (v === from.id) next.assign[k] = target
  next.people = next.people.filter((p) => p.id !== from.id)
  return next
}

/** "Não é esta pessoa": tira o rosto de qualquer grupo. */
export function excludeFace(book: PeopleBook, key: string): PeopleBook {
  return { ...book, assign: { ...book.assign, [key]: '-' } }
}

export function removePerson(book: PeopleBook, id: string): PeopleBook {
  const assign = { ...book.assign }
  for (const [k, v] of Object.entries(assign)) if (v === id) delete assign[k]
  return { people: book.people.filter((p) => p.id !== id), assign }
}

/** Fotos de uma pessoa com nome (para o Lote e a galeria por convidado). */
export function photosOf(assets: AssetMeta[], book: PeopleBook, personId: string, strictness: Strictness = 'normal'): string[] {
  return groupPeople(assets, book, strictness).find((g) => g.id === personId)?.photos ?? []
}
