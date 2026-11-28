import type { Conversation, Pane } from './store'
import type { Status } from '../ui/ds'

/** Estado visible de una conversación: los cuatro del sistema de diseño más `error`. */
export function convStatus(c: Conversation | undefined, pane: Pane | undefined): Status {
  if (pane) {
    if (pane.asks.length || pane.status === 'approval') return 'needs'
    if (pane.status === 'working' || pane.status === 'loading') return 'working'
    if (pane.status === 'error') return 'error'
    if (pane.unread) return 'new'
    return 'ready'
  }
  if (c?.running) return 'working'
  if (c?.unread) return 'new'
  return 'ready'
}

/** "ahora", "hace 5 min", "hace 3 h", "ayer", "lun", "12 nov". */
export function ago(ts: number) {
  if (!ts) return ''
  const s = Date.now() / 1000 - ts
  if (s < 60) return 'ahora'
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`
  const d = new Date(ts * 1000)
  if (s < 2 * 86400) return 'ayer'
  if (s < 7 * 86400) return d.toLocaleDateString('es-ES', { weekday: 'short' })
  return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })
}

/** Versión corta para filas estrechas: "ahora", "5 min", "3 h", "ayer"… */
export const agoShort = (ts: number) => ago(ts).replace(/^hace /, '')
