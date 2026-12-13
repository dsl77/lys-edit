import { useSyncExternalStore } from 'react'
import { cameraShoot, cameraStart, cameraStop } from './desktop'

/** Estado da câmera ligada por USB (tethering), compartilhado entre as telas. */
export interface CameraState {
  status: 'desligada' | 'conectando' | 'conectada'
  model?: string
  received: number
  lastName?: string
  error?: string
}

export interface CameraPrefs {
  id?: string
  /** Pasta onde as fotos da câmera são gravadas. */
  dir?: string
  /** A câmera não grava no cartão, só no computador. */
  pcOnly: boolean
  /** Abre cada foto nova assim que chega. */
  openNew: boolean
  /** Preset aplicado em cada foto assim que ela chega da câmera. */
  presetId?: string
}

let state: CameraState = { status: 'desligada', received: 0 }
const subs = new Set<() => void>()
const subscribe = (f: () => void) => {
  subs.add(f)
  return () => subs.delete(f)
}

export function setCamera(patch: Partial<CameraState>) {
  state = { ...state, ...patch }
  for (const f of subs) f()
}
export const getCamera = () => state
export const useCamera = () => useSyncExternalStore(subscribe, getCamera)

const KEY = 'lys:camera'
export function loadCameraPrefs(): CameraPrefs {
  try {
    return { pcOnly: false, openNew: true, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return { pcOnly: false, openNew: true }
  }
}
export function saveCameraPrefs(p: CameraPrefs) {
  localStorage.setItem(KEY, JSON.stringify(p))
}

export async function connectCamera(id: string, dir: string, pcOnly: boolean) {
  setCamera({ status: 'conectando', error: undefined, received: 0, lastName: undefined })
  try {
    await cameraStart(id, dir, pcOnly)
  } catch (e) {
    setCamera({ status: 'desligada', error: String(e) })
  }
}

export async function disconnectCamera() {
  await cameraStop().catch(() => {})
  setCamera({ status: 'desligada' })
}

export async function shootCamera(): Promise<string | undefined> {
  try {
    await cameraShoot()
    return undefined
  } catch (e) {
    return String(e)
  }
}
