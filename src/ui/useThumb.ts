import { useEffect, useState } from 'react'
import { getThumbnail } from '../core/catalog'

const cache = new Map<string, string>()
const pending = new Map<string, Promise<string | undefined>>()

/** URL da miniatura, com cache em memória para rolagem rápida na grade. */
export function useThumb(id: string | undefined) {
  const [url, setUrl] = useState(() => (id ? cache.get(id) : undefined))
  useEffect(() => {
    if (!id) return
    const hit = cache.get(id)
    if (hit) {
      setUrl(hit)
      return
    }
    let alive = true
    let p = pending.get(id)
    if (!p) {
      p = getThumbnail(id).then((b) => {
        if (!b) return undefined
        const u = URL.createObjectURL(b)
        cache.set(id, u)
        return u
      })
      pending.set(id, p)
    }
    p.then((u) => alive && setUrl(u))
    return () => {
      alive = false
    }
  }, [id])
  return url
}

export function forgetThumbs(ids: string[]) {
  for (const id of ids) {
    const u = cache.get(id)
    if (u) URL.revokeObjectURL(u)
    cache.delete(id)
    pending.delete(id)
  }
}
