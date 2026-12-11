import { describe, expect, it } from 'vitest'
import { defaultAdjustments } from '../adjustments'
import { applySelection, decodeSelection, encodeSelection, galleryHtml, shortId, DEFAULT_GALLERY } from '../gallery'
import type { AssetMeta } from '../types'

const asset = (id: string): AssetMeta => ({ id, name: `${id}.jpg`, size: 1, type: 'image/jpeg', width: 1, height: 1, capturedAt: 0, importedAt: 0, sha256: '', rating: 0, flag: 'none', adjustments: defaultAdjustments(), history: [], historyIndex: 0, versions: [] })

describe('galeria do cliente', () => {
  it('código de seleção vai e volta, com acentos, dentro de uma mensagem', () => {
    const code = encodeSelection({ g: 'abc', fav: ['1', '2'], notes: { '2': 'deixar em preto e branco, ótima' } })
    const back = decodeSelection(`Oi! Minha seleção: ${code} obrigado`)
    expect(back?.fav).toEqual(['1', '2'])
    expect(back?.notes['2']).toBe('deixar em preto e branco, ótima')
    expect(decodeSelection('sem código')).toBeUndefined()
  })

  it('aplica favoritas e comentários e conta as que faltam', () => {
    const list = [asset('aaaa-1111-bbbb'), asset('cccc-2222-dddd'), asset('eeee-3333-ffff')]
    const r = applySelection(list, { g: 'g1', fav: [shortId(list[0]), 'naoexiste'], notes: { [shortId(list[1])]: 'clarear' } }, true)
    expect(r.found).toBe(2)
    expect(r.missing).toBe(1)
    expect(r.assets[0].flag).toBe('pick')
    expect(r.assets[0].client?.fav).toBe(true)
    expect(r.assets[1].client?.note).toBe('clarear')
    expect(r.assets[1].flag).toBe('none')
    expect(r.assets[2].client).toBeUndefined()
  })

  it('página da galeria é autocontida e escapa o título', async () => {
    const html = await galleryHtml('g1', { ...DEFAULT_GALLERY, title: 'Ana & Leo <3', password: 'x' }, [{ id: '1', file: '0001-a.jpg', name: 'a.jpg' }])
    expect(html).toContain('<title>Ana &amp; Leo &lt;3</title>')
    expect(html).not.toMatch(/<script[^>]+src=/)
    expect(html).not.toContain('"pass":"x"')
  })
})

describe('galeria em outros idiomas', () => {
  it('troca os textos fixos e mantém os dados do cliente', async () => {
    const { galleryHtml, DEFAULT_GALLERY } = await import('../gallery')
    const html = await galleryHtml('g1', { ...DEFAULT_GALLERY, title: "Ana 'Copiar'", lang: 'en' }, [{ id: 'a', file: 'a.jpg', name: 'a.jpg' }])
    expect(html).toContain('<html lang="en">')
    expect(html).toContain("'Send my selection'")
    expect(html).not.toContain("'Enviar minha seleção'")
    expect(html).toContain('Tap the heart')
    expect(html).toContain("Ana &#39;Copiar&#39;")
    expect(html).toContain("Ana 'Copiar'")
  })
})
