import { describe, expect, it } from 'vitest'
import { applyPartial, defaultAdjustments, pickGroups } from '../adjustments'
import { analyze, applyFaces, dHash, groupBursts, hamming, laplacianVariance, sharpnessScore, toGray, type Pixels } from '../analysis'
import { buildFileName, estimateRemaining } from '../exporter'
import { canRedo, canUndo, pushHistory, redo, undo } from '../history'
import { suggestFlag } from '../suggest'
import type { AssetMeta, Issue } from '../types'
import { autoAdjust, faceLuma } from '../auto'
import { matchMoved, newInWatch, subfolderFor } from '../ingest'

function image(w: number, h: number, fn: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = fn(x, y)
    const i = (y * w + x) * 4
    data[i] = data[i + 1] = data[i + 2] = v
    data[i + 3] = 255
  }
  return { data, width: w, height: h }
}
const checker = (size: number) => image(128, 128, (x, y) => ((Math.floor(x / size) + Math.floor(y / size)) % 2 ? 230 : 25))
const blurred = image(128, 128, (x) => 60 + (x / 127) * 120)

function asset(over: Partial<AssetMeta> = {}): AssetMeta {
  const adjustments = defaultAdjustments()
  return { id: 'a', name: 'IMG_0001.jpg', size: 1, type: 'image/jpeg', width: 10, height: 10, capturedAt: new Date(2026, 11, 11, 12).getTime(), importedAt: 0, sha256: 'x', rating: 0, flag: 'none', adjustments, history: [{ label: 'Importada', adjustments, at: 0 }], historyIndex: 0, versions: [], ...over }
}

describe('análise de imagem', () => {
  it('foto com detalhe fino é mais nítida que um degradê', () => {
    const sharp = analyze(checker(2))
    const soft = analyze(blurred)
    expect(sharp.sharpness).toBeGreaterThan(soft.sharpness)
    expect(soft.issues).toContain('Desfocada')
    expect(sharp.issues).not.toContain('Desfocada')
  })
  it('detecta superexposição e subexposição', () => {
    expect(analyze(image(64, 64, () => 255)).issues).toContain('Superexposta')
    expect(analyze(image(64, 64, () => 2)).issues).toContain('Subexposta')
  })
  it('laplaciano de imagem lisa é zero', () => {
    const flat = image(32, 32, () => 128)
    expect(laplacianVariance(toGray(flat), 32, 32)).toBe(0)
    expect(sharpnessScore(0)).toBe(0)
  })
  it('dHash: imagens iguais têm distância 0 e diferentes ficam distantes', () => {
    const a = checker(16)
    const h1 = dHash(toGray(a), 128, 128)
    expect(hamming(h1, dHash(toGray(a), 128, 128))).toBe(0)
    const other = image(128, 128, (x, y) => (x * 2 + y) % 256)
    expect(hamming(h1, dHash(toGray(other), 128, 128))).toBeGreaterThan(10)
  })
})

describe('agrupamento de rajadas', () => {
  it('agrupa fotos próximas no tempo e parecidas, e escolhe a de maior nota', () => {
    const h = '0f0f0f0f0f0f0f0f'
    const { groups, best } = groupBursts([
      { id: '1', capturedAt: 1000, hash: h, score: 40 },
      { id: '2', capturedAt: 1500, hash: h, score: 90 },
      { id: '3', capturedAt: 2000, hash: h, score: 60 },
      { id: '4', capturedAt: 60_000, hash: 'f0f0f0f0f0f0f0f0', score: 70 },
    ])
    expect([...groups.values()]).toEqual([['1', '2', '3'], ['4']])
    expect([...best]).toEqual(['2'])
  })
  it('duplicata quase idêntica entra no grupo mesmo longe no tempo', () => {
    const { groups } = groupBursts([
      { id: '1', capturedAt: 0, hash: 'ffffffffffffffff' },
      { id: '2', capturedAt: 999_999, hash: 'fffffffffffffffe' },
    ])
    expect(groups.size).toBe(1)
  })
})

describe('sugestões da IA', () => {
  const an = (score: number, issues: ('Desfocada' | 'Superexposta')[] = []) => ({ sharpness: 50, exposure: 50, clippedHigh: 0, clippedLow: 0, hash: '', score, issues })
  it('escolhe a melhor do grupo e rejeita só as com problema', () => {
    expect(suggestFlag(asset({ bestInGroup: true, analysis: an(90) }), 3)).toBe('pick')
    expect(suggestFlag(asset({ analysis: an(80) }), 3)).toBe('none')
    expect(suggestFlag(asset({ analysis: an(30, ['Desfocada']) }), 3)).toBe('reject')
  })
  it('foto isolada desfocada é rejeitada; boa é escolhida', () => {
    expect(suggestFlag(asset({ analysis: an(30, ['Desfocada']) }), 1)).toBe('reject')
    expect(suggestFlag(asset({ analysis: an(70) }), 1)).toBe('pick')
  })
})

describe('histórico não destrutivo', () => {
  it('desfaz e refaz, e um novo passo descarta o futuro', () => {
    let a = asset()
    a = pushHistory(a, 'Exposição', { ...a.adjustments, exposure: 1 })
    a = pushHistory(a, 'Contraste', { ...a.adjustments, contrast: 20 })
    expect(a.history.length).toBe(3)
    a = undo(a)
    expect(a.adjustments.contrast).toBe(0)
    expect(a.adjustments.exposure).toBe(1)
    expect(canRedo(a)).toBe(true)
    a = redo(a)
    expect(a.adjustments.contrast).toBe(20)
    a = undo(undo(a))
    expect(canUndo(a)).toBe(false)
    a = pushHistory(a, 'Vinheta', { ...a.adjustments, vignette: -30 })
    expect(a.history.map((h) => h.label)).toEqual(['Importada', 'Vinheta'])
  })
  it('não altera o objeto original (imutável)', () => {
    const a = asset()
    pushHistory(a, 'Exposição', { ...a.adjustments, exposure: 2 })
    expect(a.adjustments.exposure).toBe(0)
  })
})

describe('ajustes', () => {
  it('copia só os grupos escolhidos', () => {
    const src = { ...defaultAdjustments(), exposure: 1.5, temperature: 30, vignette: -20 }
    const patch = pickGroups(src, ['tom'])
    expect(patch).toHaveProperty('exposure', 1.5)
    expect(patch).not.toHaveProperty('temperature')
    const out = applyPartial(defaultAdjustments(), patch)
    expect(out.exposure).toBe(1.5)
    expect(out.vignette).toBe(0)
  })
  it('arrays HSL são copiados, não compartilhados', () => {
    const a = defaultAdjustments()
    const b = applyPartial(defaultAdjustments(), pickGroups(a, ['hsl']))
    b.hslHue[0] = 50
    expect(a.hslHue[0]).toBe(0)
  })
})

describe('exportação', () => {
  it('monta nomes pelo modelo, sem repetir', () => {
    const used = new Set<string>()
    const a = asset({ rating: 4 })
    expect(buildFileName('casamento-{seq}', a, 7, 'image/jpeg', used)).toBe('casamento-0007.jpg')
    expect(buildFileName('{nome}_{estrelas}', a, 1, 'image/png', used)).toBe('IMG_0001_4.png')
    expect(buildFileName('{nome}_{estrelas}', a, 2, 'image/png', used)).toBe('IMG_0001_4-2.png')
    expect(buildFileName('{data}', a, 1, 'image/webp', used)).toBe('2026-12-11.webp')
    expect(buildFileName('a/b:c', a, 1, 'image/jpeg', used)).toBe('a_b_c.jpg')
    // Renomear como no exemplo pedido: texto + número do arquivo original, extensão em minúsculas/maiúsculas.
    const b = { ...a, name: '_K8A7007.CR3' }
    expect(buildFileName('', b, 1, 'image/jpeg', new Set(), { renameMode: 'texto-original', customText: 'DS' })).toBe('DS-7007.jpg')
    expect(buildFileName('', b, 3, 'image/jpeg', new Set(), { renameMode: 'texto-seq', customText: 'Ana', startNumber: 10, extCase: 'mai' })).toBe('Ana-0012.JPG')
    expect(buildFileName('', b, 1, 'image/jpeg', new Set(), { renameMode: 'original' })).toBe('_K8A7007.jpg')
    expect(buildFileName('', { ...b, name: 'foto.jpg' }, 5, 'image/jpeg', new Set(), { renameMode: 'texto-original', customText: 'DS' })).toBe('DS-0005.jpg')
  })
  it('estima o tempo restante pela média recente', () => {
    expect(estimateRemaining([], 10)).toBe(0)
    expect(estimateRemaining([100, 200, 300], 10)).toBe(2000)
  })
})

describe('IA de rostos aplicada à seleção', () => {
  const base = { sharpness: 20, exposure: 50, clippedHigh: 0, clippedLow: 0, hash: '0', score: 40, issues: ['Desfocada'] as Issue[] }
  const face = (blink: [number, number], sharpness: number, w = 0.2) => ({ box: [0.4, 0.3, w, w] as [number, number, number, number], blink, sharpness })

  it('rosto nítido anula "Desfocada" (fundo desfocado de propósito) e sobe a nota', () => {
    const r = applyFaces(base, [face([0.05, 0.1], 70)])
    expect(r.issues).not.toContain('Desfocada')
    expect(r.score).toBeGreaterThan(base.score)
  })
  it('olhos fechados viram problema e tiram pontos', () => {
    const r = applyFaces({ ...base, issues: [], sharpness: 70, score: 70 }, [face([0.8, 0.9], 70)])
    expect(r.issues).toContain('Olhos fechados')
    expect(r.score).toBeLessThan(70)
  })
  it('piscada de um olho só não conta como olhos fechados', () => {
    const r = applyFaces({ ...base, issues: [] }, [face([0.9, 0.1], 70)])
    expect(r.issues).not.toContain('Olhos fechados')
  })
  it('rostos minúsculos no fundo são ignorados', () => {
    const r = applyFaces({ ...base, issues: [] }, [face([0.9, 0.9], 10, 0.02)])
    expect(r.issues).toEqual([])
  })
  it('foto com olhos fechados nunca é sugerida como escolhida', () => {
    const a = { analysis: { ...base, issues: ['Olhos fechados'] as Issue[], score: 90 }, bestInGroup: true } as AssetMeta
    expect(suggestFlag(a, 1)).toBe('reject')
    expect(suggestFlag(a, 3)).toBe('none')
  })
})

describe('ajuste automático', () => {
  const solid = (r: number, g: number, b: number) => {
    const data = new Uint8ClampedArray(64 * 64 * 4)
    for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i)
    return { data, width: 64, height: 64 }
  }
  it('foto escura ganha exposição; clara perde', () => {
    expect(autoAdjust(solid(30, 30, 30)).exposure!).toBeGreaterThan(0.5)
    expect(autoAdjust(solid(220, 220, 220)).exposure!).toBeLessThan(-0.5)
  })
  it('foto azulada esquenta e foto alaranjada esfria', () => {
    expect(autoAdjust(solid(90, 110, 150)).temperature!).toBeGreaterThan(5)
    expect(autoAdjust(solid(160, 110, 80)).temperature!).toBeLessThan(-5)
  })
  it('cinza neutro não mexe no balanço de branco', () => {
    const r = autoAdjust(solid(118, 118, 118))
    expect(Math.abs(r.temperature!)).toBeLessThanOrEqual(1)
    expect(Math.abs(r.tint!)).toBeLessThanOrEqual(1)
  })
  it('expõe pela pele quando há rosto', () => {
    const img = solid(200, 200, 200)
    const fl = faceLuma(img, [0.25, 0.25, 0.5, 0.5])!
    expect(fl).toBeGreaterThan(0.5)
    expect(autoAdjust(img, 0.05).exposure!).toBeGreaterThan(0.5)
  })
})

describe('ingestão no desktop', () => {
  it('monta a subpasta pela data da captura e pelo ensaio, sem sair da pasta escolhida', () => {
    const t = new Date(2026, 11, 11, 15).getTime()
    expect(subfolderFor('{data} {ensaio}', t, 'Casamento Ana')).toBe('2026-12-11 Casamento Ana')
    expect(subfolderFor('{data} {ensaio}', t, '')).toBe('2026-12-11')
    expect(subfolderFor('../{ensaio}/brutos', t, 'X: Y')).toBe('X Y/brutos')
    expect(subfolderFor('', t, 'Z')).toBe('')
  })
  it('reconecta por nome e tamanho, só quando há um candidato', () => {
    const lost = [
      { id: '1', name: 'IMG_1.CR2', size: 10 },
      { id: '2', name: 'IMG_2.CR2', size: 20 },
      { id: '3', name: 'IMG_3.CR2', size: 30 },
    ] as AssetMeta[]
    const found = [
      { path: '/novo/img_1.cr2', name: 'img_1.cr2', size: 10, modified: 0 },
      { path: '/a/IMG_2.CR2', name: 'IMG_2.CR2', size: 20, modified: 0 },
      { path: '/b/IMG_2.CR2', name: 'IMG_2.CR2', size: 20, modified: 0 },
      { path: '/c/IMG_3.CR2', name: 'IMG_3.CR2', size: 31, modified: 0 },
    ]
    const m = matchMoved(lost, found)
    expect([...m]).toEqual([['1', '/novo/img_1.cr2']])
  })
  it('pasta observada ignora o que já está no catálogo (original ou cópia) e o que foi recusado', () => {
    const assets = [{ path: '/trabalho/a.jpg', sourcePath: '/cartao/a.jpg' }] as AssetMeta[]
    const f = (p: string) => ({ path: p, name: p, size: 1, modified: 0 })
    const r = newInWatch([f('/cartao/a.jpg'), f('/trabalho/a.jpg'), f('/cartao/b.jpg'), f('/cartao/ruim.jpg')], assets, new Set(['/cartao/ruim.jpg']))
    expect(r.map((x) => x.path)).toEqual(['/cartao/b.jpg'])
  })
})
