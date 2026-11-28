/**
 * Integración con la app de escritorio (Tauri). En el navegador todo esto no hace nada.
 * Tauri inyecta `window.__TAURI__` porque la app usa `withGlobalTauri` y la ventana tiene
 * permiso para la URL del puente (src-tauri/capabilities/default.json).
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
/** Contador del icono del Dock. 0 lo quita. */
export function setDockBadge(n: number) {
  const t = tauri()
  if (!t?.window || n === lastBadge) return
  lastBadge = n
  t.window.getCurrentWindow().setBadgeCount(n > 0 ? n : undefined).catch(() => {})
}

let permission: Promise<boolean> | null = null
/** Notificación del sistema, solo si la ventana no está en primer plano. */
export async function notify(title: string, body?: string) {
  const n = tauri()?.notification
  if (!n || typeof document === "undefined" || document.hasFocus()) return
  permission ??= n.isPermissionGranted().then(ok => ok || n.requestPermission().then(r => r === 'granted')).catch(() => false)
  if (await permission) n.sendNotification({ title, body })
}
