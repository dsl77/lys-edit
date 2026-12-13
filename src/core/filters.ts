import type { Adjustments } from './types'

export interface FilterLook {
  name: string
  /** Cor de amostra do botão (só visual). */
  swatch: string
  adj: Partial<Adjustments>
}

export interface FilterTheme {
  id: string
  label: string
  looks: FilterLook[]
}

const bw = (extra: Partial<Adjustments>): Partial<Adjustments> => ({ saturation: -100, vibrance: 0, splitShadowSat: 0, splitHighlightSat: 0, gradeMidSat: 0, gradeGlobalSat: 0, ...extra })
const hsl = (vals: Record<number, number>) => Array.from({ length: 8 }, (_, i) => vals[i] ?? 0)

/** Filtros prontos do NORVA Pro, agrupados por tema. Cada um mexe só nos campos que define. */
export const FILTER_THEMES: FilterTheme[] = [
  {
    id: 'natural',
    label: 'Natural',
    looks: [
      { name: 'Limpo', swatch: 'linear-gradient(135deg,#e9e4da,#9fb3b0)', adj: { contrast: 8, shadows: 12, highlights: -10, vibrance: 12, clarity: 6 } },
      { name: 'Luz suave', swatch: 'linear-gradient(135deg,#f4ede2,#cbbfae)', adj: { exposure: 0.15, contrast: -10, highlights: -20, shadows: 18, clarity: -8, vibrance: 6 } },
      { name: 'Vivo', swatch: 'linear-gradient(135deg,#ffd27a,#3fa08f)', adj: { contrast: 14, vibrance: 28, saturation: 6, clarity: 10, dehaze: 6 } },
      { name: 'Neutro frio', swatch: 'linear-gradient(135deg,#dfe7ea,#7d93a0)', adj: { temperature: -10, tint: 2, contrast: 6, vibrance: 6 } },
    ],
  },
  {
    id: 'retrato',
    label: 'Retrato',
    looks: [
      { name: 'Pele de pêssego', swatch: 'linear-gradient(135deg,#f6d3c0,#c98f78)', adj: { temperature: 8, tint: 4, highlights: -12, shadows: 10, hslSat: hsl({ 1: -8 }), hslLum: hsl({ 1: 10 }), texture: -10 } },
      { name: 'Estúdio', swatch: 'linear-gradient(135deg,#ece9e4,#5f5a55)', adj: { contrast: 16, whites: 8, blacks: -8, clarity: 8, vibrance: 6 } },
      { name: 'Retrato fosco', swatch: 'linear-gradient(135deg,#d8cfc6,#7a6e66)', adj: { contrast: -6, curve: [0, 22, 70, 74, 128, 130, 190, 194, 255, 248], vibrance: -6 } },
      { name: 'Dourado', swatch: 'linear-gradient(135deg,#f2c98a,#8a5b33)', adj: { temperature: 16, splitHighlightHue: 42, splitHighlightSat: 22, splitShadowHue: 25, splitShadowSat: 8 } },
    ],
  },
  {
    id: 'casamento',
    label: 'Casamento',
    looks: [
      { name: 'Branco nupcial', swatch: 'linear-gradient(135deg,#fbfaf6,#c9c3b8)', adj: { exposure: 0.2, highlights: -30, whites: 10, shadows: 14, temperature: -4, vibrance: -4 } },
      { name: 'Romântico', swatch: 'linear-gradient(135deg,#f3d6d2,#a8747a)', adj: { temperature: 6, tint: 8, contrast: -8, gradeMidHue: 345, gradeMidSat: 10, clarity: -10 } },
      { name: 'Filme claro', swatch: 'linear-gradient(135deg,#efe6d2,#9a8f78)', adj: { exposure: 0.25, contrast: -12, curve: [0, 18, 64, 72, 128, 136, 192, 200, 255, 246], vibrance: -10, splitShadowHue: 200, splitShadowSat: 10 } },
      { name: 'Festa à noite', swatch: 'linear-gradient(135deg,#3a2c3c,#d7a25f)', adj: { contrast: 12, shadows: 16, temperature: 6, dehaze: 8, splitHighlightHue: 38, splitHighlightSat: 14 } },
    ],
  },
  {
    id: 'cinema',
    label: 'Cinema',
    looks: [
      { name: 'Azul e laranja', swatch: 'linear-gradient(135deg,#2f6f86,#e39550)', adj: { splitShadowHue: 195, splitShadowSat: 30, splitHighlightHue: 32, splitHighlightSat: 24, contrast: 12 } },
      { name: 'Verde noir', swatch: 'linear-gradient(135deg,#1f3a33,#a8b39a)', adj: { gradeGlobalHue: 150, gradeGlobalSat: 10, contrast: 18, saturation: -18, blacks: -10 } },
      { name: 'Desbotado', swatch: 'linear-gradient(135deg,#cbc3b5,#5e6b70)', adj: { curve: [0, 30, 80, 82, 170, 168, 255, 236], saturation: -14, splitShadowHue: 210, splitShadowSat: 12 } },
      { name: 'Sépia de cinema', swatch: 'linear-gradient(135deg,#c9a27a,#3b2a1e)', adj: { saturation: -40, splitShadowHue: 30, splitShadowSat: 20, splitHighlightHue: 40, splitHighlightSat: 18, contrast: 10 } },
    ],
  },
  {
    id: 'pb',
    label: 'Preto e branco',
    looks: [
      { name: 'Clássico', swatch: 'linear-gradient(135deg,#f1f1f1,#1b1b1b)', adj: bw({ contrast: 18, clarity: 10 }) },
      { name: 'Suave', swatch: 'linear-gradient(135deg,#dedede,#6a6a6a)', adj: bw({ contrast: -8, shadows: 20, highlights: -16 }) },
      { name: 'Alto contraste', swatch: 'linear-gradient(135deg,#ffffff,#000000)', adj: bw({ contrast: 40, whites: 14, blacks: -18, clarity: 18 }) },
      { name: 'Selênio', swatch: 'linear-gradient(135deg,#e4e1ea,#2d2833)', adj: bw({ contrast: 12, splitShadowHue: 275, splitShadowSat: 14 }) },
    ],
  },
  {
    id: 'vintage',
    label: 'Vintage',
    looks: [
      { name: 'Polaroide', swatch: 'linear-gradient(135deg,#efe2c6,#6f8c8a)', adj: { curve: [0, 26, 64, 70, 128, 132, 192, 196, 255, 240], temperature: 8, splitShadowHue: 180, splitShadowSat: 14, vignette: -18 } },
      { name: 'Anos 70', swatch: 'linear-gradient(135deg,#e2b467,#7d4a2a)', adj: { temperature: 18, tint: 6, saturation: -10, gradeMidHue: 35, gradeMidSat: 14, curve: [0, 20, 255, 240] } },
      { name: 'Papel antigo', swatch: 'linear-gradient(135deg,#e8dcc0,#6b5a44)', adj: { saturation: -55, temperature: 14, contrast: -6, vignette: -24 } },
      { name: 'Cruzado', swatch: 'linear-gradient(135deg,#d8f08a,#3d4f9a)', adj: { curveR: [0, 0, 64, 50, 192, 210, 255, 255], curveB: [0, 30, 255, 220], curveG: [0, 0, 64, 58, 192, 200, 255, 255] } },
    ],
  },
  {
    id: 'paisagem',
    label: 'Paisagem',
    looks: [
      { name: 'Céu profundo', swatch: 'linear-gradient(135deg,#4b7fc2,#e7eef5)', adj: { highlights: -30, dehaze: 14, hslLum: hsl({ 5: -18 }), hslSat: hsl({ 5: 14 }), clarity: 12 } },
      { name: 'Verde mata', swatch: 'linear-gradient(135deg,#2f6b3a,#bcd18a)', adj: { hslHue: hsl({ 3: -10 }), hslSat: hsl({ 3: 16, 2: 8 }), vibrance: 14, clarity: 14 } },
      { name: 'Pôr do sol', swatch: 'linear-gradient(135deg,#f08a4b,#5a2d58)', adj: { temperature: 20, tint: 8, highlights: -22, vibrance: 18, gradeGlobalHue: 25, gradeGlobalSat: 8 } },
      { name: 'Neblina', swatch: 'linear-gradient(135deg,#dfe4e6,#8b979c)', adj: { dehaze: -24, contrast: -10, saturation: -12, temperature: -6 } },
    ],
  },
  {
    id: 'noite',
    label: 'Noite',
    looks: [
      { name: 'Neon', swatch: 'linear-gradient(135deg,#d03fa0,#2bd1d9)', adj: { vibrance: 26, contrast: 16, hslSat: hsl({ 6: 18, 7: 18, 4: 12 }), blacks: -12, dehaze: 10 } },
      { name: 'Luz de vela', swatch: 'linear-gradient(135deg,#f2b25e,#2a1a10)', adj: { temperature: 24, shadows: 18, noiseLuma: 20, noiseColor: 30 } },
      { name: 'Cidade fria', swatch: 'linear-gradient(135deg,#7ea6c8,#14202c)', adj: { temperature: -18, contrast: 14, splitHighlightHue: 35, splitHighlightSat: 12, noiseColor: 25 } },
    ],
  },
]
