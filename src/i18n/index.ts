/**
 * Idiomas da interface (português, espanhol e inglês), do jeito mais leve possível:
 * o código continua escrito em português e um único MutationObserver troca, na tela, os textos
 * e os atributos `aria-label`/`placeholder` pelos do dicionário. Nada é gravado em disco além da
 * escolha do idioma (localStorage); em português o observador nem é ligado.
 * Os dicionários são carregados só quando o idioma é escolhido.
 */
export type Lang = 'pt' | 'es' | 'en'
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'pt', label: 'Português' },
  { id: 'es', label: 'Español' },
  { id: 'en', label: 'English' },
]
const KEY = 'lys:idioma'
const ATTRS = ['aria-label', 'placeholder', 'label']
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE'])

let lang: Lang = 'pt'
let dict: Record<string, string> | undefined
let observer: MutationObserver | undefined
let ptTitle: string | undefined

const origText = new WeakMap<Node, string>()
const wroteText = new WeakMap<Node, string>()
const origAttr = new WeakMap<Element, Record<string, string>>()
const wroteAttr = new WeakMap<Element, Record<string, string>>()

export function initialLang(): Lang {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
  if (saved === 'pt' || saved === 'es' || saved === 'en') return saved
  const nav = (typeof navigator !== 'undefined' ? navigator.language : 'pt').toLowerCase()
  return nav.startsWith('es') ? 'es' : nav.startsWith('en') ? 'en' : 'pt'
}

export function currentLang(): Lang {
  return lang
}

/** Para testes e para o dicionário já carregado. */
export function setDictionary(l: Lang, d: Record<string, string> | undefined) {
  lang = l
  dict = l === 'pt' ? undefined : d
}

/** Traduz um texto em português; devolve o próprio texto se não houver tradução. */
export function tr(s: string): string {
  if (!dict || !s) return s
  const t = s.trim()
  if (!t) return s
  let out = dict[t]
  if (out === undefined && /\d/.test(t)) {
    const nums: string[] = []
    const k = t.replace(/\d+(?:[.,]\d+)?/g, (m) => (nums.push(m), '#'))
    const v = dict[k]
    if (v !== undefined) {
      let i = 0
      out = v.replace(/#/g, () => nums[i++] ?? '#')
    }
  }
  if (out === undefined || out === t) return s
  return s.slice(0, s.length - s.trimStart().length) + out + s.slice(s.trimEnd().length)
}

function textNode(n: Node) {
  const p = n.parentElement
  if (!p || SKIP.has(p.tagName) || p.closest('[data-no-tr]')) return
  const v = n.nodeValue ?? ''
  if (wroteText.get(n) === v) return
  const t = tr(v)
  if (t === v) {
    wroteText.delete(n)
    return
  }
  origText.set(n, v)
  wroteText.set(n, t)
  n.nodeValue = t
}

function attr(el: Element, name: string) {
  const v = el.getAttribute(name)
  if (v === null || el.closest('[data-no-tr]')) return
  const wrote = wroteAttr.get(el) ?? {}
  if (wrote[name] === v) return
  const t = tr(v)
  if (t === v) {
    delete wrote[name]
    return
  }
  const orig = origAttr.get(el) ?? {}
  orig[name] = v
  wrote[name] = t
  origAttr.set(el, orig)
  wroteAttr.set(el, wrote)
  el.setAttribute(name, t)
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return textNode(root)
  if (!(root instanceof Element)) return
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = tw.nextNode(); n; n = tw.nextNode()) textNode(n)
  for (const name of ATTRS) {
    if (root.hasAttribute(name)) attr(root, name)
    root.querySelectorAll(`[${name}]`).forEach((el) => attr(el, name))
  }
}

/** Volta tudo o que foi traduzido para o português original. */
function restore() {
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (wroteText.get(n) === n.nodeValue) n.nodeValue = origText.get(n) ?? n.nodeValue
    wroteText.delete(n)
  }
  for (const name of ATTRS)
    document.body.querySelectorAll(`[${name}]`).forEach((el) => {
      const w = wroteAttr.get(el)
      if (w && w[name] === el.getAttribute(name)) el.setAttribute(name, origAttr.get(el)![name])
      if (w) delete w[name]
    })
}

async function load(l: Lang): Promise<Record<string, string> | undefined> {
  if (l === 'es') return (await import('./es.json')).default as Record<string, string>
  if (l === 'en') return (await import('./en.json')).default as Record<string, string>
  return undefined
}

/** Troca o idioma da tela inteira e guarda a escolha. */
export async function applyLang(l: Lang): Promise<void> {
  const d = await load(l)
  observer?.disconnect()
  observer = undefined
  if (dict) restore()
  setDictionary(l, d)
  try {
    localStorage.setItem(KEY, l)
  } catch {
    /* sem armazenamento: só não lembra a escolha */
  }
  document.documentElement.lang = l === 'pt' ? 'pt-BR' : l
  ptTitle ??= document.title
  document.title = tr(ptTitle)
  if (!dict) return
  walk(document.body)
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') textNode(m.target)
      else if (m.type === 'attributes') attr(m.target as Element, m.attributeName!)
      else m.addedNodes.forEach(walk)
    }
  })
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
}

/** Texto original (em português) de um nó, mesmo depois de traduzido na tela. */
export function ptText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const v = node.nodeValue ?? ''
    return wroteText.get(node) === v ? (origText.get(node) ?? v) : v
  }
  let s = ''
  node.childNodes.forEach((c) => {
    if (c.nodeType === Node.TEXT_NODE || c.nodeType === Node.ELEMENT_NODE) s += ptText(c)
  })
  return s
}

/** Valor original (em português) de um atributo traduzido. */
export function ptAttr(el: Element, name: string): string | null {
  const v = el.getAttribute(name)
  return v !== null && wroteAttr.get(el)?.[name] === v ? origAttr.get(el)![name] : v
}

/** Como `closest('[aria-label="…"]')`, mas pelo rótulo original em português. */
export function closestLabel(el: Element, label: string): Element | null {
  for (let a: Element | null = el; a; a = a.parentElement) if (ptAttr(a, 'aria-label') === label) return a
  return null
}
