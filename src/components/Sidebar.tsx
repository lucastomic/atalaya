import { useMemo, useState } from 'react'
import { PanelLeftClose, Search } from 'lucide-react'
import { actions, useStore, type Conversation } from '../lib/store'
import { displayName, orbOf } from '../lib/agents'
import { agoShort, convStatus } from '../lib/status'
import { ConversationRow, Kbd, Mark, type Status } from '../ui/ds'

type Filter = 'all' | 'active' | 'new'
interface Row { id: string; profile: string; title: string; snippet: string; ts: number; status: Status; paneKey?: string }

/** Barra izquierda (⌘B): la lista única de conversaciones de todos los agentes. */
export function Sidebar() {
  const profiles = useStore(s => s.profiles)
  const panes = useStore(s => s.panes)
  const focused = useStore(s => s.focused)
  const conversations = useStore(s => s.conversations)
  const loaded = useStore(s => s.convLoaded)
  const conn = useStore(s => s.conn)
  const [filter, setFilter] = useState<Filter>('all')

  const { shown, counts } = useMemo(() => {
    const now = Date.now() / 1000
    const list: Row[] = Object.values(conversations).map((c: Conversation) => {
      const pane = panes.find(p => p.sessionId === c.id)
      const status = convStatus(c, pane)
      return { id: c.id, profile: c.profile, title: c.title || pane?.title || c.preview || 'Sin título', snippet: c.preview,
        ts: status === 'working' || status === 'needs' ? now : c.lastActive, status, paneKey: pane?.key }
    })
    for (const p of panes) {
      if (!p.sessionId || conversations[p.sessionId]) continue
      list.push({ id: p.sessionId, profile: p.profile, title: p.title, snippet: '', ts: now, status: convStatus(undefined, p), paneKey: p.key })
    }
    const active = (r: Row) => r.status === 'working' || r.status === 'needs'
    return {
      counts: { active: list.filter(active).length, new: list.filter(r => r.status === 'new').length },
      shown: list.filter(r => filter === 'all' || (filter === 'active' ? active(r) : r.status === 'new')).sort((a, b) => b.ts - a.ts)
    }
  }, [conversations, panes, filter])

  const name = (p: string) => displayName(p, profiles.find(x => x.name === p)?.display_name)

  return (
    <nav className="side" aria-label="Conversaciones">
      <div className="side-brand" data-tauri-drag-region>
        <Mark size={20} />
        <span className="side-word">atalaya</span>
        <span className={`conn conn-${conn}`} title={conn === 'open' ? 'Conectado a Hermes' : conn === 'error' ? 'Sin conexión con Hermes' : 'Conectando…'} />
        <span style={{ flex: 1 }} />
        <button className="at-icon-btn" aria-label="Ocultar barra lateral" title="Ocultar barra lateral (⌘B)" onClick={() => actions.toggleSidebar(false)}>
          <PanelLeftClose size={16} strokeWidth={1.5} />
        </button>
      </div>

      <button className="side-search" onClick={() => actions.openSwitcher()}>
        <Search size={16} strokeWidth={1.5} /><span>Buscar conversación</span><Kbd keys={['⌘', 'K']} />
      </button>

      <div className="side-section">
        <span className="at-label">Conversaciones</span>
      </div>
      <div className="side-filters" role="tablist" aria-label="Filtrar conversaciones">
        {([['all', 'Todas', 0], ['active', 'Activas', counts.active], ['new', 'Sin leer', counts.new]] as const).map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'is-on' : ''} onClick={() => setFilter(k)}>
            {label}{n ? <span className="side-filter-n">{n}</span> : null}
          </button>
        ))}
      </div>

      <div className="side-list">
        {!loaded && <div className="side-empty">Cargando conversaciones…</div>}
        {loaded && shown.length === 0 && (
          <div className="side-empty">{filter === 'all' ? 'Aún no hay conversaciones.' : filter === 'active' ? 'Ningún agente está trabajando.' : 'No hay respuestas sin leer.'}</div>
        )}
        {shown.map(r => (
          <ConversationRow key={r.id} agent={name(r.profile)} orb={orbOf(r.profile)} title={r.title} snippet={r.snippet}
            time={r.status === 'working' || r.status === 'needs' ? '' : agoShort(r.ts)} status={r.status}
            selected={!!r.paneKey && r.paneKey === focused} open={!!r.paneKey}
            onClick={() => (r.paneKey ? actions.focus(r.paneKey) : actions.openExisting(r.profile, { id: r.id, title: r.title }))} />
        ))}
      </div>
    </nav>
  )
}
