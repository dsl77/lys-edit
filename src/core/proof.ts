import { buildProofLut, parseIcc, type IccProfile } from './icc'
/**
 * Prova de cor para impressão (simulação aproximada, sem perfil ICC do laboratório):
 * mostra na tela como a foto tende a sair no papel. O papel não é tão branco quanto a tela,
 * a tinta não chega ao preto puro e o papel não reproduz cores muito saturadas, sobretudo
 * nas luzes e nas sombras. Tudo roda no mesmo shader da prévia, sem passo extra.
 */
export type ProofId = 'brilhante' | 'fosco' | 'offset' | 'jornal'

export interface ProofCondition {
  id: ProofId
  label: string
  /** Branco do papel, em luz linear (R, G, B). */
  white: [number, number, number]
  /** Preto mais escuro que a tinta alcança, em luz linear. */
  black: number
  /** Saturação máxima que o papel reproduz nos tons médios (0 a 1). */
  sat: number
}

export const PROOFS: ProofCondition[] = [
  { id: 'brilhante', label: 'Papel fotográfico brilhante (laboratório)', white: [0.97, 0.97, 0.955], black: 0.012, sat: 0.9 },
  { id: 'fosco', label: 'Papel fosco / fine art', white: [0.94, 0.93, 0.89], black: 0.035, sat: 0.76 },
  { id: 'offset', label: 'Gráfica offset (revista, álbum impresso)', white: [0.93, 0.93, 0.905], black: 0.025, sat: 0.68 },
  { id: 'jornal', label: 'Papel comum / jornal', white: [0.86, 0.85, 0.8], black: 0.07, sat: 0.5 },
]

export function proofById(id: string | undefined): ProofCondition {
  return PROOFS.find((p) => p.id === id) ?? PROOFS[0]
}

/** Saturação que o papel aceita em cada claridade (0 a 1): menor nas luzes e sombras extremas. */
export function satLimit(sat: number, lightness: number): number {
  const d = Math.abs(2 * lightness - 1)
  return sat * (1 - 0.65 * d * d)
}

// ---------- Perfis ICC reais ----------


const parsed = new Map<string, IccProfile>()
const luts = new Map<string, Uint8Array>()

/** Lê o perfil (uma vez) e devolve a tabela 3D da prova, guardada só em memória. */
export function iccProofLut(item: { id: string; name: string; data: ArrayBuffer }, intent: number, paper: boolean): Uint8Array {
  const key = `${item.id}|${intent}|${paper ? 1 : 0}`
  let lut = luts.get(key)
  if (!lut) {
    let p = parsed.get(item.id)
    if (!p) {
      p = parseIcc(item.data, item.name)
      parsed.set(item.id, p)
    }
    lut = buildProofLut(p, { intent, paper })
    if (luts.size >= 4) luts.delete(luts.keys().next().value!)
    luts.set(key, lut)
  }
  return lut
}
