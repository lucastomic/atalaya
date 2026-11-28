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
