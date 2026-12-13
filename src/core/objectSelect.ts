import type { ObjMask } from './types'

/**
 * Seleção de objeto por caixa, leve e local (sem modelo pesado): modelos de cor do objeto
 * (dentro da caixa) e do fundo (em volta), refinados algumas vezes, com suavização,
 * preenchimento de buracos e só as partes ligadas ao miolo da caixa.
 */
export function selectObject(rgba: Float32Array, W: number, H: number, box: { x: number; y: number; w: number; h: number }): Uint8Array {
  const N = W * H
  const col = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    // Cor com raiz (aproxima a percepção) e luminância pesando menos que a cor.
    const r = Math.sqrt(Math.max(0, rgba[i * 4])), g = Math.sqrt(Math.max(0, rgba[i * 4 + 1])), b = Math.sqrt(Math.max(0, rgba[i * 4 + 2]))
    const l = (r + g + b) / 3
    col[i * 3] = l * 0.7
    col[i * 3 + 1] = r - g
    col[i * 3 + 2] = (r + g) / 2 - b
  }
  const inBox = (x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h
  const label = new Uint8Array(N) // 1 = objeto
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inBox(x, y)) label[y * W + x] = 1

  const K = 6
  const fit = (want: number): Float32Array => {
    // k-médias simples, começando de amostras espalhadas.
    const idx: number[] = []
    for (let i = 0; i < N; i++) if (label[i] === want) idx.push(i)
    const c = new Float32Array(K * 3)
    if (!idx.length) return c
    for (let k = 0; k < K; k++) {
      const i = idx[Math.floor(((k + 0.5) / K) * idx.length)]
      c.set(col.subarray(i * 3, i * 3 + 3), k * 3)
    }
    const step = Math.max(1, Math.floor(idx.length / 6000))
    for (let it = 0; it < 6; it++) {
      const sum = new Float32Array(K * 4)
      for (let n = 0; n < idx.length; n += step) {
        const i = idx[n]
        let best = 0, bd = Infinity
        for (let k = 0; k < K; k++) {
          const d = (col[i * 3] - c[k * 3]) ** 2 + (col[i * 3 + 1] - c[k * 3 + 1]) ** 2 + (col[i * 3 + 2] - c[k * 3 + 2]) ** 2
          if (d < bd) { bd = d; best = k }
        }
        sum[best * 4] += col[i * 3]; sum[best * 4 + 1] += col[i * 3 + 1]; sum[best * 4 + 2] += col[i * 3 + 2]; sum[best * 4 + 3]++
      }
      for (let k = 0; k < K; k++) if (sum[k * 4 + 3]) for (let j = 0; j < 3; j++) c[k * 3 + j] = sum[k * 4 + j] / sum[k * 4 + 3]
    }
    return c
  }
  const near = (c: Float32Array, i: number) => {
    let bd = Infinity
    for (let k = 0; k < K; k++) {
      const d = (col[i * 3] - c[k * 3]) ** 2 + (col[i * 3 + 1] - c[k * 3 + 1]) ** 2 + (col[i * 3 + 2] - c[k * 3 + 2]) ** 2
      if (d < bd) bd = d
    }
    return bd
  }
  const score = new Float32Array(N)
  const tmp = new Float32Array(N)
  const blur = (a: Float32Array, r: number) => {
    for (let y = 0; y < H; y++) {
      let s = 0
      for (let x = -r; x < W + r; x++) {
        if (x + r < W) s += a[y * W + Math.min(W - 1, x + r)]
        if (x - r - 1 >= 0) s -= a[y * W + x - r - 1]
        if (x >= 0) tmp[y * W + x] = s / (2 * r + 1)
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0
      for (let y = -r; y < H + r; y++) {
        if (y + r < H) s += tmp[Math.min(H - 1, y + r) * W + x]
        if (y - r - 1 >= 0) s -= tmp[(y - r - 1) * W + x]
        if (y >= 0) a[y * W + x] = s / (2 * r + 1)
      }
    }
  }
  for (let it = 0; it < 4; it++) {
    const fg = fit(1)
    const bg = fit(0)
    for (let i = 0; i < N; i++) score[i] = near(bg, i) - near(fg, i)
    blur(score, Math.max(1, Math.round(Math.min(W, H) / 120)))
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x
      label[i] = inBox(x, y) && score[i] > 0 ? 1 : 0
    }
  }

  // Só as partes ligadas ao miolo da caixa (o objeto costuma estar no centro do que se marcou).
  const keep = new Uint8Array(N)
  const stack: number[] = []
  const cx0 = box.x + box.w * 0.3, cx1 = box.x + box.w * 0.7, cy0 = box.y + box.h * 0.3, cy1 = box.y + box.h * 0.7
  for (let y = Math.floor(cy0); y < cy1; y++) for (let x = Math.floor(cx0); x < cx1; x++) {
    const i = y * W + x
    if (label[i] && !keep[i]) { keep[i] = 1; stack.push(i) }
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % W, y = (i - x) / W
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue
      const j = ny * W + nx
      if (label[j] && !keep[j]) { keep[j] = 1; stack.push(j) }
    }
  }
  // Buracos: o que não se liga à borda da caixa por fora do objeto vira objeto.
  const out = new Uint8Array(N)
  const bx0 = Math.max(0, Math.floor(box.x)), by0 = Math.max(0, Math.floor(box.y))
  const bx1 = Math.min(W - 1, Math.ceil(box.x + box.w) - 1), by1 = Math.min(H - 1, Math.ceil(box.y + box.h) - 1)
  const seen = new Uint8Array(N)
  const push = (x: number, y: number) => {
    const i = y * W + x
    if (!keep[i] && !seen[i]) { seen[i] = 1; stack.push(i) }
  }
  for (let x = bx0; x <= bx1; x++) { push(x, by0); push(x, by1) }
  for (let y = by0; y <= by1; y++) { push(bx0, y); push(bx1, y) }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % W, y = (i - x) / W
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < bx0 || ny < by0 || nx > bx1 || ny > by1) continue
      push(nx, ny)
    }
  }
  const soft = new Float32Array(N)
  for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
    const i = y * W + x
    soft[i] = keep[i] || !seen[i] ? 1 : 0
  }
  blur(soft, 1)
  for (let i = 0; i < N; i++) out[i] = Math.round(Math.min(1, soft[i]) * 255)
  return out
}

/** Guarda a máscara em 16 níveis, em sequências (valor, repetições), como base64. */
export function encodeMask(m: Uint8Array): string {
  const bytes: number[] = []
  let i = 0
  while (i < m.length) {
    const v = m[i] >> 4
    let n = 1
    while (i + n < m.length && m[i + n] >> 4 === v && n < 4096) n++
    // 4 bits de valor + 12 bits de (repetições - 1)
    const run = n - 1
    bytes.push((v << 4) | (run >> 8), run & 255)
    i += n
  }
  let s = ''
  for (let j = 0; j < bytes.length; j += 8192) s += String.fromCharCode(...bytes.slice(j, j + 8192))
  return btoa(s)
}

export function decodeMask(b64: string, size: number): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(size)
  let o = 0
  for (let j = 0; j + 1 < bin.length && o < size; j += 2) {
    const a = bin.charCodeAt(j), b = bin.charCodeAt(j + 1)
    const v = (a >> 4) * 17
    const n = (((a & 15) << 8) | b) + 1
    out.fill(v, o, Math.min(size, o + n))
    o += n
  }
  return out
}

/** Desenha as máscaras de objeto num contexto do tamanho da foto (w x h). */
export function drawObjects(ctx: OffscreenCanvasRenderingContext2D, objects: ObjMask[] | undefined, w: number, h: number) {
  for (const ob of objects ?? []) {
    const a = decodeMask(ob.rle, ob.mw * ob.mh)
    const img = new ImageData(ob.mw, ob.mh)
    for (let i = 0; i < a.length; i++) {
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255
      img.data[i * 4 + 3] = a[i]
    }
    const c = new OffscreenCanvas(ob.mw, ob.mh)
    c.getContext('2d')!.putImageData(img, 0, 0)
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(c, ob.x * w, ob.y * h, ob.w * w, ob.h * h)
    ctx.restore()
  }
}

/** Seleciona o objeto dentro da caixa (0..1) na foto carregada no renderizador. */
export function pickObject(r: import('./renderer').Renderer, box: { x: number; y: number; w: number; h: number }): ObjMask | undefined {
  const W = r.width
  const H = r.height
  // Região: a caixa com uma folga em volta (é de onde vem o modelo de cor do fundo).
  const pad = 0.18
  const gx0 = Math.max(0, (box.x - box.w * pad) * W), gy0 = Math.max(0, (box.y - box.h * pad) * H)
  const gx1 = Math.min(W, (box.x + box.w * (1 + pad)) * W), gy1 = Math.min(H, (box.y + box.h * (1 + pad)) * H)
  let level = 0
  while (Math.max(gx1 - gx0, gy1 - gy0) / 2 ** level > 420 && level < 8) level++
  const f = 2 ** level
  const lw = Math.max(1, Math.floor(W / f)), lh = Math.max(1, Math.floor(H / f))
  const rx = Math.floor(gx0 / f), ry = Math.floor(gy0 / f)
  const rw = Math.min(lw, Math.ceil(gx1 / f)) - rx, rh = Math.min(lh, Math.ceil(gy1 / f)) - ry
  if (rw < 8 || rh < 8) return undefined
  const px = r.readSource(rx, ry, rw, rh, level)
  if (!px) return undefined
  const b = { x: box.x * W / f - rx, y: box.y * H / f - ry, w: box.w * W / f, h: box.h * H / f }
  const m = selectObject(px, rw, rh, b)
  const bx = Math.max(0, Math.floor(b.x)), by = Math.max(0, Math.floor(b.y))
  const bw = Math.min(rw, Math.ceil(b.x + b.w)) - bx, bh = Math.min(rh, Math.ceil(b.y + b.h)) - by
  const crop = new Uint8Array(bw * bh)
  let any = 0
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const v = m[(y + by) * rw + x + bx]
      crop[y * bw + x] = v
      any += v > 127 ? 1 : 0
    }
  if (any < 4) return undefined
  return { x: ((bx + rx) * f) / W, y: ((by + ry) * f) / H, w: (bw * f) / W, h: (bh * f) / H, mw: bw, mh: bh, rle: encodeMask(crop) }
}
