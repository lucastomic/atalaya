import type { Conversation, Pane } from './store'
import type { Status } from '../ui/ds'
import { t, locale } from './i18n'

/** Visible state of a conversation: the four design system states plus `error`. */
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

/** "now", "5 min ago", "3 h ago", "yesterday", "Mon", "Nov 12" (localized). */
export function ago(ts: number) {
  if (!ts) return ''
  const s = Date.now() / 1000 - ts
  if (s < 60) return t('lib.ago.now')
  if (s < 3600) return t('lib.ago.min', { n: Math.floor(s / 60) })
  if (s < 86400) return t('lib.ago.hours', { n: Math.floor(s / 3600) })
  const d = new Date(ts * 1000)
  if (s < 2 * 86400) return t('lib.ago.yesterday')
  if (s < 7 * 86400) return d.toLocaleDateString(locale(), { weekday: 'short' })
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })
}

/** Short version for narrow rows: "now", "5 min", "3 h", "yesterday"… */
export const agoShort = (ts: number) => {
  let s = ago(ts)
  const pre = t('lib.ago.prefix'), suf = t('lib.ago.suffix')
  if (pre && s.startsWith(pre)) s = s.slice(pre.length)
  if (suf && s.endsWith(suf)) s = s.slice(0, -suf.length)
  return s
}
