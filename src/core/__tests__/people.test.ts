import { describe, expect, it } from 'vitest'
import { alignTransform, decodeSig, encodeSig, keyPoints } from '../faceAlign'
import type { FaceInfo } from '../faceTypes'
import { excludeFace, groupPeople, mergeGroups, nameGroup, photosOf, removePerson, type PeopleBook } from '../people'
import type { AssetMeta } from '../types'

// Gerador determinístico: cada pessoa tem uma direção; cada foto dela soma um pouco de ruído.
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1
}
const rand = rng(7)
const unit = (v: number[]) => {
  const n = Math.hypot(...v)
  return Float32Array.from(v.map((x) => x / n))
}
const base = [0, 1, 2, 3].map(() => unit(Array.from({ length: 128 }, rand)))
const sigOf = (p: number, noise = 0.55) => encodeSig(unit(Array.from(base[p], (x) => x + (rand() * noise) / Math.sqrt(128) * 3)))

const poly = {} as FaceInfo['poly']
const face = (sig: string, w = 0.1): FaceInfo => ({ box: [0.4, 0.3, w, w * 1.3], blink: [0, 0], smile: 0, sharpness: 60, poly, sig })
const asset = (id: string, faces: FaceInfo[]) => ({ id, name: id, width: 1000, height: 800, faces }) as unknown as AssetMeta

// 0 = Ana em 6 fotos, 1 = Leo em 5, 2 = convidado em 2, 3 = alguém numa foto só.
const assets: AssetMeta[] = [
  asset('a1', [face(sigOf(0)), face(sigOf(1))]),
  asset('a2', [face(sigOf(0))]),
  asset('a3', [face(sigOf(0)), face(sigOf(1)), face(sigOf(2))]),
  asset('a4', [face(sigOf(0)), face(sigOf(3), 0.04)]),
  asset('a5', [face(sigOf(1))]),
  asset('a6', [face(sigOf(0)), face(sigOf(1))]),
  asset('a7', [face(sigOf(0)), face(sigOf(2)), face(sigOf(1))]),
  asset('a8', [face(''), face(sigOf(1))]),
]
const empty: PeopleBook = { people: [], assign: {} }
let n = 0
const id = () => `p${++n}`

describe('assinaturas de rosto', () => {
  it('codifica em 8 bits e volta com cosseno quase 1', () => {
    const v = base[0]
    const back = decodeSig(encodeSig(v))!
    let d = 0
    for (let i = 0; i < 128; i++) d += v[i] * back[i]
    expect(d).toBeGreaterThan(0.999)
    expect(encodeSig(v)).toHaveLength(172)
    expect(decodeSig('')).toBeUndefined()
  })

  it('alinha olhos e boca na posição de referência', () => {
    // Rosto de 200 px de largura, girado 10 graus: os pontos alinhados caem no gabarito.
    const ring = (cx: number, cy: number) => Array.from({ length: 16 }, (_, i) => [cx + Math.cos(i) * 0.01, cy + Math.sin(i) * 0.01]).flat()
    const rot = (x: number, y: number): [number, number] => {
      const a = (10 * Math.PI) / 180
      const dx = x - 500
      const dy = y - 400
      return [(500 + dx * Math.cos(a) - dy * Math.sin(a)) / 1000, (400 + dx * Math.sin(a) + dy * Math.cos(a)) / 1000]
    }
    const pts = [rot(430, 380), rot(570, 380), rot(445, 540), rot(555, 540)]
    const lips = new Array(22).fill(0)
    ;[lips[0], lips[1]] = pts[2]
    ;[lips[20], lips[21]] = pts[3]
    const p = { eyeR: ring(...pts[0]), eyeL: ring(...pts[1]), lips } as unknown as FaceInfo['poly']
    const t = alignTransform(p, 1000, 1000)!
    const kp = keyPoints(p, 1000, 1000)!
    const map = ([x, y]: [number, number]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]
    const [l, r] = [map(kp[0]), map(kp[1])]
    expect(Math.abs(l[1] - r[1])).toBeLessThan(1.5) // olhos na horizontal
    expect(r[0] - l[0]).toBeGreaterThan(30)
    expect(r[0] - l[0]).toBeLessThan(40)
    // Rosto minúsculo (olhos a 5 px) é ignorado.
    expect(alignTransform(p, 40, 40)).toBeUndefined()
  })
})

describe('agrupamento por pessoa', () => {
  it('separa as pessoas e nunca junta dois rostos da mesma foto', () => {
    const groups = groupPeople(assets, empty)
    const big = groups.filter((g) => g.photos.length > 1).map((g) => g.photos.length).sort((a, b) => b - a)
    expect(big).toEqual([6, 6, 2])
    for (const g of groups) expect(new Set(g.faces.map((f) => f.assetId)).size).toBe(g.faces.length)
    // Rosto sem assinatura ('' = pequeno demais) fica de fora.
    expect(groups.some((g) => g.faces.some((f) => f.key === 'a8:0'))).toBe(false)
  })

  it('dar nome guarda a pessoa e as fotos novas dela entram sozinhas', () => {
    const ana = groupPeople(assets, empty).find((g) => g.faces.some((f) => f.key === 'a2:0'))!
    const book = nameGroup(empty, ana, 'Ana', id)
    const pid = book.people[0].id
    expect(book.people[0].name).toBe('Ana')
    const more = [...assets, asset('a9', [face(sigOf(0))])]
    const g = groupPeople(more, book).find((x) => x.id === pid)!
    expect(g.name).toBe('Ana')
    expect(g.photos).toContain('a9')
    expect(photosOf(more, book, pid)).toEqual(g.photos)
    // Mesmo nome em outro grupo junta os dois; nome vazio esquece.
    const leo = groupPeople(assets, book).find((x) => x.faces.some((f) => f.key === 'a5:0'))!
    const joined = nameGroup(book, leo, ' ana ', id)
    expect(joined.people).toHaveLength(1)
    expect(groupPeople(assets, joined).find((x) => x.id === pid)!.faces.length).toBeGreaterThan(10)
    const named = groupPeople(assets, book).find((x) => x.id === pid)!
    expect(nameGroup(book, named, '', id).people).toHaveLength(0)
    expect(removePerson(book, pid).people).toHaveLength(0)
  })

  it('juntar e tirar rostos errados', () => {
    const groups = groupPeople(assets, empty)
    const g2 = groups.find((g) => g.faces.some((f) => f.key === 'a3:2'))!
    const ana = groups.find((g) => g.faces.some((f) => f.key === 'a2:0'))!
    const merged = mergeGroups(empty, g2, ana, id)
    const after = groupPeople(assets, merged).find((g) => g.faces.some((f) => f.key === 'a2:0'))!
    expect(after.faces.map((f) => f.key)).toContain('a3:2')
    const ex = excludeFace(empty, 'a2:0')
    expect(groupPeople(assets, ex).some((g) => g.faces.some((f) => f.key === 'a2:0'))).toBe(false)
  })
})
