/**
 * Leitor de perfis ICC (v2 e v4) para a prova de impressão, sem dependências.
 * Entende perfis de tabela (lut8 "mft1", lut16 "mft2", lutAtoB "mAB ", lutBtoA "mBA ") de
 * impressoras e laboratórios (CMYK, RGB, cinza) e perfis de matriz e curvas (RGB e cinza).
 * Com ele montamos uma tabela 3D pequena (sRGB da tela → como sai no papel) que o shader
 * aplica na prévia. Nada é gravado em disco além do próprio perfil, guardado no catálogo.
 */

export type Lab = [number, number, number]
type Fn = (v: number[]) => number[]

export interface IccProfile {
  name: string
  /** Espaço do aparelho: 'RGB', 'CMYK', 'GRAY'… */
  colorSpace: string
  channels: number
  /** 'Lab' ou 'XYZ' */
  pcs: string
  /** Branco do papel (XYZ relativo a D50) para simular a cor do papel. */
  white: [number, number, number]
  /** Aparelho → Lab, por intenção (0 perceptual, 1 colorimétrico relativo). */
  toLab(intent: number): (dev: number[]) => Lab
  /** Lab → aparelho, por intenção. */
  fromLab(intent: number): (lab: Lab) => number[]
}

const D50: [number, number, number] = [0.9642, 1, 0.8249]

// ---------- leitura binária ----------

class Reader {
  v: DataView
  constructor(buf: ArrayBuffer) {
    this.v = new DataView(buf)
  }
  u8(o: number) {
    return this.v.getUint8(o)
  }
  u16(o: number) {
    return this.v.getUint16(o)
  }
  u32(o: number) {
    return this.v.getUint32(o)
  }
  s15(o: number) {
    return this.v.getInt32(o) / 65536
  }
  sig(o: number) {
    let s = ''
    for (let i = 0; i < 4; i++) s += String.fromCharCode(this.v.getUint8(o + i))
    return s
  }
}

// ---------- curvas ----------

type Curve = (x: number) => number

function readCurve(r: Reader, o: number): { f: Curve; size: number } {
  const type = r.sig(o)
  if (type === 'curv') {
    const n = r.u32(o + 8)
    const size = 12 + 2 * n
    if (n === 0) return { f: (x) => x, size }
    if (n === 1) {
      const g = r.u16(o + 12) / 256
      return { f: (x) => Math.pow(Math.max(0, x), g), size }
    }
    const t = new Float64Array(n)
    for (let i = 0; i < n; i++) t[i] = r.u16(o + 12 + 2 * i) / 65535
    return { f: (x) => interp1(t, x), size }
  }
  if (type === 'para') {
    const kind = r.u16(o + 8)
    const count = [1, 3, 4, 5, 7][kind] ?? 1
    const p: number[] = []
    for (let i = 0; i < count; i++) p.push(r.s15(o + 12 + 4 * i))
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = p
    const pow = (x: number) => (x > 0 ? Math.pow(x, g) : 0)
    const fn: Curve =
      kind === 0
        ? (x) => pow(x)
        : kind === 1
          ? (x) => (x >= -b / a ? pow(a * x + b) : 0)
          : kind === 2
            ? (x) => (x >= -b / a ? pow(a * x + b) + c : c)
            : kind === 3
              ? (x) => (x >= d ? pow(a * x + b) : c * x)
              : (x) => (x >= d ? pow(a * x + b) + e : c * x + f)
    return { f: fn, size: 12 + 4 * count }
  }
  throw new Error(`Curva ICC desconhecida: ${type}`)
}

function readCurves(r: Reader, o: number, n: number): Curve[] {
  const out: Curve[] = []
  for (let i = 0; i < n; i++) {
    const { f, size } = readCurve(r, o)
    out.push(f)
    o += (size + 3) & ~3
  }
  return out
}

function interp1(t: ArrayLike<number>, x: number): number {
  const n = t.length - 1
  const p = Math.min(Math.max(x, 0), 1) * n
  const i = Math.min(Math.floor(p), n - 1)
  const f = p - i
  return t[i] + (t[i + 1] - t[i]) * f
}

/** Inverso de uma curva crescente (para perfis de matriz e curvas), por bisseção. */
function invertCurve(c: Curve): Curve {
  const N = 1024
  const t = new Float64Array(N + 1)
  for (let i = 0; i <= N; i++) t[i] = c(i / N)
  return (y) => {
    if (y <= t[0]) return 0
    if (y >= t[N]) return 1
    let lo = 0
    let hi = N
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (t[m] <= y) lo = m
      else hi = m
    }
    const d = t[hi] - t[lo]
    return (lo + (d > 0 ? (y - t[lo]) / d : 0)) / N
  }
}

// ---------- CLUT com interpolação multilinear ----------

function clut(grid: number[], outCh: number, data: Float64Array): Fn {
  const n = grid.length
  const stride: number[] = new Array(n)
  let s = outCh
  for (let i = n - 1; i >= 0; i--) {
    stride[i] = s
    s *= grid[i]
  }
  const corners = 1 << n
  return (v) => {
    const base: number[] = []
    const frac: number[] = []
    for (let i = 0; i < n; i++) {
      const g = grid[i] - 1
      const p = Math.min(Math.max(v[i], 0), 1) * g
      const k = Math.min(Math.floor(p), g - 1 < 0 ? 0 : g - 1)
      base.push(k)
      frac.push(g > 0 ? p - k : 0)
    }
    const out = new Array(outCh).fill(0)
    for (let c = 0; c < corners; c++) {
      let w = 1
      let idx = 0
      for (let i = 0; i < n; i++) {
        const bit = (c >> (n - 1 - i)) & 1
        const g = grid[i] - 1
        w *= bit ? frac[i] : 1 - frac[i]
        idx += Math.min(base[i] + bit, g) * stride[i]
      }
      if (w === 0) continue
      for (let o = 0; o < outCh; o++) out[o] += w * data[idx + o]
    }
    return out
  }
}

// ---------- tipos de tabela ----------

function readLut(r: Reader, o: number, isB2A: boolean, pcs: string): { f: Fn; enc: 'legacy' | 'v4' | 'v8' } {
  const type = r.sig(o)
  const inCh = r.u8(o + 8)
  const outCh = r.u8(o + 9)
  if (type === 'mft2' || type === 'mft1') {
    const g = r.u8(o + 10)
    const m: number[] = []
    for (let i = 0; i < 9; i++) m.push(r.s15(o + 12 + 4 * i))
    const wide = type === 'mft2'
    const inEntries = wide ? r.u16(o + 48) : 256
    const outEntries = wide ? r.u16(o + 50) : 256
    let p = wide ? o + 52 : o + 48
    const val = wide ? (q: number) => r.u16(q) / 65535 : (q: number) => r.u8(q) / 255
    const step = wide ? 2 : 1
    const inT: Float64Array[] = []
    for (let c = 0; c < inCh; c++) {
      const t = new Float64Array(inEntries)
      for (let i = 0; i < inEntries; i++, p += step) t[i] = val(p)
      inT.push(t)
    }
    const total = Math.pow(g, inCh) * outCh
    const data = new Float64Array(total)
    for (let i = 0; i < total; i++, p += step) data[i] = val(p)
    const outT: Float64Array[] = []
    for (let c = 0; c < outCh; c++) {
      const t = new Float64Array(outEntries)
      for (let i = 0; i < outEntries; i++, p += step) t[i] = val(p)
      outT.push(t)
    }
    const lut = clut(new Array(inCh).fill(g), outCh, data)
    const useMatrix = isB2A && pcs === 'XYZ' && inCh === 3
    const f: Fn = (v) => {
      let x = v
      if (useMatrix) x = [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]
      const a = x.map((xi, i) => interp1(inT[i], xi))
      return lut(a).map((y, i) => interp1(outT[i], y))
    }
    return { f, enc: wide ? 'legacy' : 'v8' }
  }
  if (type === 'mAB ' || type === 'mBA ') {
    const offB = r.u32(o + 12)
    const offMat = r.u32(o + 16)
    const offM = r.u32(o + 20)
    const offClut = r.u32(o + 24)
    const offA = r.u32(o + 28)
    const ab = type === 'mAB '
    // Em A→B: A tem inCh curvas, B e M têm outCh. Em B→A: B e M têm inCh, A tem outCh.
    const nB = ab ? outCh : inCh
    const nA = ab ? inCh : outCh
    const B = offB ? readCurves(r, o + offB, nB) : undefined
    const M = offM ? readCurves(r, o + offM, nB) : undefined
    const A = offA ? readCurves(r, o + offA, nA) : undefined
    let mat: number[] | undefined
    if (offMat) {
      mat = []
      for (let i = 0; i < 12; i++) mat.push(r.s15(o + offMat + 4 * i))
    }
    let table: Fn | undefined
    if (offClut) {
      const q = o + offClut
      const grid: number[] = []
      for (let i = 0; i < inCh; i++) grid.push(r.u8(q + i))
      const prec = r.u8(q + 16)
      const total = grid.reduce((x, y) => x * y, 1) * outCh
      const data = new Float64Array(total)
      for (let i = 0; i < total; i++) data[i] = prec === 1 ? r.u8(q + 20 + i) / 255 : r.u16(q + 20 + 2 * i) / 65535
      table = clut(grid, outCh, data)
    }
    const curves = (cs: Curve[] | undefined, v: number[]) => (cs ? v.map((x, i) => cs[i](x)) : v)
    const matrix = (v: number[]) =>
      mat ? [0, 1, 2].map((i) => mat![i * 3] * v[0] + mat![i * 3 + 1] * v[1] + mat![i * 3 + 2] * v[2] + mat![9 + i]) : v
    const f: Fn = ab
      ? (v) => curves(B, matrix(curves(M, table ? table(curves(A, v)) : curves(A, v))))
      : (v) => {
          const x = curves(M, matrix(curves(B, v)))
          return curves(A, table ? table(x) : x)
        }
    return { f, enc: 'v4' }
  }
  throw new Error(`Tabela ICC não suportada: ${type}`)
}

// ---------- PCS ----------

function decodePcs(v: number[], pcs: string, enc: 'legacy' | 'v4' | 'v8'): Lab {
  if (pcs === 'XYZ') {
    const k = 65535 / 32768
    return xyzToLab([v[0] * k, v[1] * k, v[2] * k])
  }
  const s = enc === 'legacy' ? 65535 / 65280 : 1
  return [v[0] * s * 100, v[1] * s * 255 - 128, v[2] * s * 255 - 128]
}

function encodePcs(lab: Lab, pcs: string, enc: 'legacy' | 'v4' | 'v8'): number[] {
  if (pcs === 'XYZ') {
    const k = 32768 / 65535
    return labToXyz(lab).map((x) => x * k)
  }
  const s = enc === 'legacy' ? 65280 / 65535 : 1
  return [(lab[0] / 100) * s, ((lab[1] + 128) / 255) * s, ((lab[2] + 128) / 255) * s]
}

// ---------- cor ----------

const fLab = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
const fInv = (t: number) => (t * t * t > 216 / 24389 ? t * t * t : (116 * t - 16) / (24389 / 27))

export function xyzToLab(x: number[]): Lab {
  const fx = fLab(x[0] / D50[0])
  const fy = fLab(x[1] / D50[1])
  const fz = fLab(x[2] / D50[2])
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

export function labToXyz(l: Lab): [number, number, number] {
  const fy = (l[0] + 16) / 116
  return [D50[0] * fInv(fy + l[1] / 500), D50[1] * fInv(fy), D50[2] * fInv(fy - l[2] / 200)]
}

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const toGam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)

/** sRGB (0 a 1, com gama) → Lab D50 (matriz sRGB adaptada para D50 por Bradford). */
export function srgbToLab(rgb: number[]): Lab {
  const [r, g, b] = rgb.map(toLin)
  return xyzToLab([0.4360747 * r + 0.3850649 * g + 0.1430804 * b, 0.2225045 * r + 0.7168786 * g + 0.0606169 * b, 0.0139322 * r + 0.0971045 * g + 0.7141733 * b])
}

export function labToSrgb(l: Lab): [number, number, number] {
  const [x, y, z] = labToXyz(l)
  const r = 3.1338561 * x - 1.6168667 * y - 0.4906146 * z
  const g = -0.9787684 * x + 1.9161415 * y + 0.033454 * z
  const b = 0.0719453 * x - 0.2289914 * y + 1.4052427 * z
  return [r, g, b].map((c) => toGam(Math.min(Math.max(c, 0), 1))) as [number, number, number]
}

export function deltaE(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

// ---------- perfil ----------

function readText(r: Reader, o: number, size: number): string {
  const type = r.sig(o)
  if (type === 'desc') {
    const n = r.u32(o + 8)
    let s = ''
    for (let i = 0; i < n - 1 && i < 200; i++) s += String.fromCharCode(r.u8(o + 12 + i))
    return s
  }
  if (type === 'mluc') {
    const len = r.u32(o + 20)
    const off = r.u32(o + 24)
    let s = ''
    for (let i = 0; i < len && i < 400; i += 2) s += String.fromCharCode(r.u16(o + off + i))
    return s
  }
  if (type === 'text') {
    let s = ''
    for (let i = 8; i < size && i < 200; i++) {
      const c = r.u8(o + i)
      if (!c) break
      s += String.fromCharCode(c)
    }
    return s
  }
  return ''
}

export function parseIcc(buf: ArrayBuffer, fallbackName = 'Perfil ICC'): IccProfile {
  const r = new Reader(buf)
  if (buf.byteLength < 132 || r.sig(36) !== 'acsp') throw new Error('Este arquivo não é um perfil ICC.')
  const colorSpace = r.sig(16).trim()
  const pcs = r.sig(20).trim()
  const channels = { GRAY: 1, RGB: 3, CMY: 3, CMYK: 4, Lab: 3, XYZ: 3 }[colorSpace] ?? (/^\dCLR$|^[2-9A-F]CLR$/.test(r.sig(16)) ? parseInt(r.sig(16)[0], 16) : 3)
  const tags = new Map<string, { o: number; size: number }>()
  const count = r.u32(128)
  for (let i = 0; i < count; i++) {
    const e = 132 + 12 * i
    tags.set(r.sig(e), { o: r.u32(e + 4), size: r.u32(e + 8) })
  }
  const desc = tags.get('desc')
  const name = (desc && readText(r, desc.o, desc.size).trim()) || fallbackName
  const wt = tags.get('wtpt')
  const white: [number, number, number] = wt ? [r.s15(wt.o + 8), r.s15(wt.o + 12), r.s15(wt.o + 16)] : [...D50]

  const lut = (prefix: 'A2B' | 'B2A', intent: number) => {
    const t = tags.get(`${prefix}${intent}`) ?? tags.get(`${prefix}0`) ?? tags.get(`${prefix}1`)
    return t ? readLut(r, t.o, prefix === 'B2A', pcs) : undefined
  }

  // Perfis de matriz e curvas (RGB) ou só curva (cinza).
  const trc = (k: string) => {
    const t = tags.get(k)
    return t ? readCurve(r, t.o).f : undefined
  }
  const xyz = (k: string) => {
    const t = tags.get(k)
    return t ? [r.s15(t.o + 8), r.s15(t.o + 12), r.s15(t.o + 16)] : undefined
  }
  let matrixTo: ((d: number[]) => Lab) | undefined
  let matrixFrom: ((l: Lab) => number[]) | undefined
  if (colorSpace === 'RGB' && tags.has('rXYZ') && tags.has('rTRC')) {
    const cr = trc('rTRC')!
    const cg = trc('gTRC') ?? cr
    const cb = trc('bTRC') ?? cr
    const R = xyz('rXYZ')!
    const G = xyz('gXYZ')!
    const B = xyz('bXYZ')!
    const M = [R[0], G[0], B[0], R[1], G[1], B[1], R[2], G[2], B[2]]
    const inv = invert3(M)
    const ir = invertCurve(cr)
    const ig = invertCurve(cg)
    const ib = invertCurve(cb)
    matrixTo = (d) => {
      const l = [cr(d[0]), cg(d[1]), cb(d[2])]
      return xyzToLab([M[0] * l[0] + M[1] * l[1] + M[2] * l[2], M[3] * l[0] + M[4] * l[1] + M[5] * l[2], M[6] * l[0] + M[7] * l[1] + M[8] * l[2]])
    }
    matrixFrom = (lab) => {
      const x = labToXyz(lab)
      const l = [0, 1, 2].map((i) => inv[i * 3] * x[0] + inv[i * 3 + 1] * x[1] + inv[i * 3 + 2] * x[2])
      return [ir(clamp01(l[0])), ig(clamp01(l[1])), ib(clamp01(l[2]))]
    }
  } else if (colorSpace === 'GRAY' && tags.has('kTRC')) {
    const k = trc('kTRC')!
    const ik = invertCurve(k)
    matrixTo = (d) => xyzToLab([D50[0] * k(d[0]), k(d[0]), D50[2] * k(d[0])])
    matrixFrom = (lab) => [ik(clamp01(labToXyz(lab)[1]))]
  }

  const cache = new Map<string, unknown>()
  return {
    name,
    colorSpace,
    channels,
    pcs,
    white,
    toLab(intent) {
      const key = `to${intent}`
      if (!cache.has(key)) {
        const l = lut('A2B', intent)
        if (l) cache.set(key, (d: number[]) => decodePcs(l.f(d), pcs, l.enc))
        else if (matrixTo) cache.set(key, matrixTo)
        else throw new Error('O perfil não tem tabela de cor para a prova.')
      }
      return cache.get(key) as (d: number[]) => Lab
    },
    fromLab(intent) {
      const key = `from${intent}`
      if (!cache.has(key)) {
        const l = lut('B2A', intent)
        if (l) cache.set(key, (lab: Lab) => l.f(encodePcs(lab, pcs, l.enc)).map(clamp01))
        else if (matrixFrom) cache.set(key, matrixFrom)
        else throw new Error('O perfil não tem tabela de cor para a prova.')
      }
      return cache.get(key) as (lab: Lab) => number[]
    },
  }
}

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1)

function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
}

/**
 * Tabela 3D da prova (size³ pontos, RGBA de 8 bits): para cada cor sRGB da tela, como ela
 * sai no papel. Alfa 255 marca as cores que o papel não alcança (diferença acima de ~4 ΔE
 * na volta pelo perfil em colorimétrico relativo).
 */
export function buildProofLut(p: IccProfile, opts: { intent: number; paper: boolean }, size = 33): Uint8Array {
  const to = p.toLab(1)
  const from = p.fromLab(opts.intent)
  const fromRel = opts.intent === 1 ? from : p.fromLab(1)
  const out = new Uint8Array(size * size * size * 4)
  const s = [p.white[0] / D50[0], p.white[1] / D50[1], p.white[2] / D50[2]]
  let i = 0
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const lab = srgbToLab([r / (size - 1), g / (size - 1), b / (size - 1)])
        let proof = to(from(lab))
        const rel = fromRel === from ? proof : to(fromRel(lab))
        const outside = deltaE(lab, rel) > 4
        if (opts.paper) {
          const x = labToXyz(proof)
          proof = xyzToLab([x[0] * s[0], x[1] * s[1], x[2] * s[2]])
        }
        const rgb = labToSrgb(proof)
        out[i++] = Math.round(rgb[0] * 255)
        out[i++] = Math.round(rgb[1] * 255)
        out[i++] = Math.round(rgb[2] * 255)
        out[i++] = outside ? 255 : 0
      }
  return out
}
