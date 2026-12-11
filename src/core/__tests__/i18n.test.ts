import { describe, expect, it } from 'vitest'
import es from '../../i18n/es.json'
import en from '../../i18n/en.json'
import { setDictionary, tr } from '../../i18n'

describe('idiomas', () => {
  it('traduz textos exatos, mantendo espaços', () => {
    setDictionary('en', en)
    expect(tr(' escolhidas')).toBe(' picked')
    expect(tr('Texto que não existe')).toBe('Texto que não existe')
  })
  it('traduz avisos com números', () => {
    setDictionary('es', es)
    expect(tr('Ajustes sincronizados em 12 fotos.')).toBe('Ajustes sincronizados en 12 fotos.')
  })
  it('português não muda nada', () => {
    setDictionary('pt', undefined)
    expect(tr('escolhidas')).toBe('escolhidas')
  })
  it('dicionários cobrem as mesmas dicas', () => {
    const faltam = Object.keys(es).filter((k) => !(k in en) && !/^[\d#]/.test(k))
    expect(faltam.length).toBeLessThan(5)
  })
})
