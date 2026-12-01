/**
 * Desktop app integration (Tauri). In the browser all of this is a no-op.
 * Tauri injects `window.__TAURI__` because the app uses `withGlobalTauri` and the window has
 * permission for the bridge URL (src-tauri/capabilities/default.json).
 */
type TauriGlobal = {
  window?: { getCurrentWindow: () => { setBadgeCount: (n?: number) => Promise<void> } }
  notification?: {
    isPermissionGranted: () => Promise<boolean>
    requestPermission: () => Promise<string>
    sendNotification: (o: { title: string; body?: string }) => void
  }
}

const tauri = (): TauriGlobal | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__)
export const isDesktop = () => !!tauri()

let lastBadge = -1
/** Dock icon badge count. 0 removes it. */
export function setDockBadge(n: number) {
  const t = tauri()
  if (!t?.window || n === lastBadge) return
  lastBadge = n
  t.window.getCurrentWindow().setBadgeCount(n > 0 ? n : undefined).catch(() => {})
}

let permission: Promise<boolean> | null = null
/** System notification, only when the window is not focused. */
export async function notify(title: string, body?: string) {
  const n = tauri()?.notification
  if (!n || typeof document === "undefined" || document.hasFocus()) return
  permission ??= n.isPermissionGranted().then(ok => ok || n.requestPermission().then(r => r === 'granted')).catch(() => false)
  if (await permission) n.sendNotification({ title, body })
}

// ---------------------------------------------------------------- windows
// Several windows (one per screen): each keeps its own panels. They talk through Tauri events.

type TauriEvents = {
  emit: (event: string, payload?: unknown) => Promise<void>
  listen: <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void>
}
const events = () => (tauri() as unknown as { event?: TauriEvents } | undefined)?.event

/** This window's label: `main`, or `w-<id>` for the extra ones (from the URL the app opened). */
export const windowLabel = (): string => {
  if (typeof location === 'undefined') return 'main'
  const w = new URLSearchParams(location.search).get('w')
  return w && /^w-[a-z0-9]+$/i.test(w) ? w : 'main'
}
export const isMainWindow = () => windowLabel() === 'main'
export const canOpenWindows = () => !!events()

/** Opens a new Atalaya window; `open` puts that conversation in it. */
export function openWindow(open?: { sessionId: string; profile: string; title?: string }) {
  const q = open ? new URLSearchParams({ open: open.sessionId, profile: open.profile, ...(open.title ? { title: open.title } : {}) }).toString() : ''
  return events()?.emit('atalaya:open-window', { query: q }).catch(() => {})
}
export const focusWindow = (label: string) => events()?.emit('atalaya:focus-window', { label }).catch(() => {})
export const emitAll = (event: string, payload: unknown) => events()?.emit(event, payload).catch(() => {})
export function onEvent<T>(event: string, cb: (payload: T) => void): () => void {
  const ev = events()
  if (!ev) return () => {}
  let off: (() => void) | undefined
  let dead = false
  ev.listen<T>(event, e => cb(e.payload)).then(u => { if (dead) u(); else off = u }).catch(() => {})
  return () => { dead = true; off?.() }
}
