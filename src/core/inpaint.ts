/**
 * Preenchimento de áreas (remover objeto, tatuagem): completa o buraco com pedaços parecidos
 * da própria foto, em várias escalas (PatchMatch + votação, à moda de Wexler et al.).
 * Roda só na região em volta do buraco, então é rápido mesmo em fotos grandes, e não usa
 * modelo de IA pesado nem arquivo nenhum: tudo na memória.
 */

export interface InpaintInput {
  /** RGBA em ponto flutuante (0..1), linha a linha. */
  rgba: Float32Array
  width: number
  height: number
  /** 1 = buraco a preencher. */
  mask: Uint8Array
  seed?: number
}

const R = 3 // raio do pedaço (7x7)

function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

interface Level {
  w: number
  h: number
  img: Float32Array // RGB
  hole: Uint8Array
}

function down(l: Level): Level {
  const w = Math.max(1, l.w >> 1)
  const h = Math.max(1, l.h >> 1)
  const img = new Float32Array(w * h * 3)
  const hole = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0
      let holes = 0
      const acc = [0, 0, 0]
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const sx = Math.min(l.w - 1, x * 2 + dx)
          const sy = Math.min(l.h - 1, y * 2 + dy)
          const i = sy * l.w + sx
          if (l.hole[i]) {
            holes++
            continue
          }
          acc[0] += l.img[i * 3]
          acc[1] += l.img[i * 3 + 1]
          acc[2] += l.img[i * 3 + 2]
          n++
        }
      const o = y * w + x
      if (n) for (let c = 0; c < 3; c++) img[o * 3 + c] = acc[c] / n
      hole[o] = holes > 0 ? 1 : 0
    }
  return { w, h, img, hole }
}

/** Preenchimento suave inicial (difusão a partir da borda), usado na escala mais grossa. */
function diffuse(l: Level) {
  const { w, h, img, hole } = l
  const known = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) known[i] = hole[i] ? 0 : 1
  let left = hole.reduce((a, b) => a + b, 0)
  let guard = 0
  while (left > 0 && guard++ < w + h) {
    const next: [number, number, number, number][] = []
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (known[i]) continue
        let n = 0
        let r = 0
        let g = 0
        let b = 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
          const j = ny * w + nx
          if (!known[j]) continue
          r += img[j * 3]
          g += img[j * 3 + 1]
          b += img[j * 3 + 2]
          n++
        }
        if (n) next.push([i, r / n, g / n, b / n])
      }
    if (!next.length) break
    for (const [i, r, g, b] of next) {
      img[i * 3] = r
      img[i * 3 + 1] = g
      img[i * 3 + 2] = b
      known[i] = 1
      left--
    }
  }
}

/** Uma escala: busca dos pedaços mais parecidos (PatchMatch) e votação, algumas vezes. */
function solve(l: Level, nnf: Int32Array, iters: number, rand: () => number) {
  const { w, h, img, hole } = l
  // Origens válidas: pedaço inteiro dentro da foto e fora do buraco.
  const bad = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (x < R || y < R || x >= w - R || y >= h - R) {
        bad[y * w + x] = 1
        continue
      }
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!hole[y * w + x]) continue
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) bad[ny * w + nx] = 1
        }
    }
  const valid: number[] = []
  for (let i = 0; i < w * h; i++) if (!bad[i]) valid.push(i)
  if (!valid.length) return
  // Alvos: pixels cujo pedaço toca o buraco.
  const target: number[] = []
  const isT = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let touch = false
      for (let dy = -R; dy <= R && !touch; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && hole[ny * w + nx]) {
            touch = true
            break
          }
        }
      if (touch) {
        target.push(y * w + x)
        isT[y * w + x] = 1
      }
    }
  const dist = new Float32Array(w * h).fill(Infinity)
  const patchDist = (p: number, q: number, best: number) => {
    const px = p % w
    const py = (p / w) | 0
    const qx = q % w
    const qy = (q / w) | 0
    let d = 0
    let n = 0
    for (let dy = -R; dy <= R; dy++) {
      const y1 = py + dy
      if (y1 < 0 || y1 >= h) continue
      for (let dx = -R; dx <= R; dx++) {
        const x1 = px + dx
        if (x1 < 0 || x1 >= w) continue
        const a = (y1 * w + x1) * 3
        const b = ((qy + dy) * w + qx + dx) * 3
        const e0 = img[a] - img[b]
        const e1 = img[a + 1] - img[b + 1]
        const e2 = img[a + 2] - img[b + 2]
        d += e0 * e0 + e1 * e1 + e2 * e2
        n++
        if (d > best * n) return Infinity
      }
    }
    return n ? d / n : Infinity
  }
  for (const p of target) {
    if (nnf[p] < 0 || bad[nnf[p]]) nnf[p] = valid[(rand() * valid.length) | 0]
    dist[p] = patchDist(p, nnf[p], Infinity)
  }
  const tryQ = (p: number, q: number) => {
    if (q < 0 || q >= w * h || bad[q]) return
    const d = patchDist(p, q, dist[p])
    if (d < dist[p]) {
      dist[p] = d
      nnf[p] = q
    }
  }
  for (let it = 0; it < iters; it++) {
    for (let pass = 0; pass < 2; pass++) {
      const order = pass === 0 ? target : [...target].reverse()
      const s = pass === 0 ? -1 : 1
      for (const p of order) {
        const x = p % w
        const y = (p / w) | 0
        // Propagação: o vizinho já achou um bom pedaço? o do lado dele deve servir aqui.
        if (x + s >= 0 && x + s < w && isT[p + s]) {
          const q = nnf[p + s] - s
          if ((q % w) === ((nnf[p + s] % w) - s)) tryQ(p, q)
        }
        if (y + s >= 0 && y + s < h && isT[p + s * w]) tryQ(p, nnf[p + s * w] - s * w)
        // Busca aleatória em raios cada vez menores.
        const qx = nnf[p] % w
        const qy = (nnf[p] / w) | 0
        for (let rad = Math.max(w, h); rad >= 1; rad >>= 1) {
          const nx = Math.round(qx + (rand() * 2 - 1) * rad)
          const ny = Math.round(qy + (rand() * 2 - 1) * rad)
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) tryQ(p, ny * w + nx)
        }
      }
    }
    // Votação: cada pixel do buraco vira a média ponderada dos pedaços que o cobrem.
    const acc = new Float32Array(w * h * 4)
    let mean = 0
    let cnt = 0
    for (const p of target)
      if (Number.isFinite(dist[p])) {
        mean += dist[p]
        cnt++
      }
    const sigma = Math.max(1e-5, cnt ? mean / cnt : 1e-3)
    for (const p of target) {
      if (!Number.isFinite(dist[p])) continue
      const wgt = Math.exp(-dist[p] / (2 * sigma))
      const px = p % w
      const py = (p / w) | 0
      const qx = nnf[p] % w
      const qy = (nnf[p] / w) | 0
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const x1 = px + dx
          const y1 = py + dy
          if (x1 < 0 || y1 < 0 || x1 >= w || y1 >= h) continue
          const i = y1 * w + x1
          if (!hole[i]) continue
          const j = ((qy + dy) * w + qx + dx) * 3
          acc[i * 4] += img[j] * wgt
          acc[i * 4 + 1] += img[j + 1] * wgt
          acc[i * 4 + 2] += img[j + 2] * wgt
          acc[i * 4 + 3] += wgt
        }
    }
    for (let i = 0; i < w * h; i++) {
      if (!hole[i] || acc[i * 4 + 3] <= 0) continue
      img[i * 3] = acc[i * 4] / acc[i * 4 + 3]
      img[i * 3 + 1] = acc[i * 4 + 1] / acc[i * 4 + 3]
      img[i * 3 + 2] = acc[i * 4 + 2] / acc[i * 4 + 3]
    }
    // Distâncias mudaram com a imagem nova: recalcula para a próxima rodada.
    for (const p of target) dist[p] = patchDist(p, nnf[p], Infinity)
  }
}

/** Preenche o buraco no lugar (rgba é alterado). */
export function inpaint({ rgba, width, height, mask, seed = 7 }: InpaintInput): void {
  const rand = rng(seed)
  const base: Level = { w: width, h: height, img: new Float32Array(width * height * 3), hole: mask.slice() }
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 3; c++) base.img[i * 3 + c] = rgba[i * 4 + c]
  if (!base.hole.some(Boolean)) return
  const levels: Level[] = [base]
  while (Math.max(levels[levels.length - 1].w, levels[levels.length - 1].h) > 48 && levels.length < 8) levels.push(down(levels[levels.length - 1]))
  let prev: { l: Level; nnf: Int32Array } | undefined
  for (let k = levels.length - 1; k >= 0; k--) {
    const l = levels[k]
    const nnf = new Int32Array(l.w * l.h).fill(-1)
    if (!prev) diffuse(l)
    else {
      // Sobe de escala: cor e correspondências vêm da escala de baixo.
      const p = prev.l
      for (let y = 0; y < l.h; y++)
        for (let x = 0; x < l.w; x++) {
          const i = y * l.w + x
          const sx = Math.min(p.w - 1, x >> 1)
          const sy = Math.min(p.h - 1, y >> 1)
          const j = sy * p.w + sx
          if (l.hole[i]) for (let c = 0; c < 3; c++) l.img[i * 3 + c] = p.img[j * 3 + c]
          const q = prev.nnf[j]
          if (q >= 0) {
            const qx = Math.min(l.w - 1, (q % p.w) * 2 + (x & 1))
            const qy = Math.min(l.h - 1, ((q / p.w) | 0) * 2 + (y & 1))
            nnf[i] = qy * l.w + qx
          }
        }
    }
    solve(l, nnf, k === 0 ? 3 : 5, rand)
    prev = { l, nnf }
  }
  for (let i = 0; i < width * height; i++) if (mask[i]) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = base.img[i * 3 + c]
}
