import { useEffect, useMemo, useState } from 'react'
import { PanelLeftClose, Search } from 'lucide-react'
import { actions, useStore, type Conversation } from '../lib/store'
import { displayName, orbOf } from '../lib/agents'
import { agoShort, convStatus } from '../lib/status'
import { ConversationRow, Kbd, Mark, Orb, type Status } from '../ui/ds'
import { t } from '../lib/i18n'

type Filter = 'all' | 'active' | 'new'
const AGENTS_KEY = 'atalaya.sidebar.agents'
interface Row { id: string; profile: string; title: string; snippet: string; ts: number; status: Status; paneKey?: string }

/** Left sidebar (⌘B): the single list of conversations across all agents. */
export function Sidebar() {
  const profiles = useStore(s => s.profiles)
  const panes = useStore(s => s.panes)
  const focused = useStore(s => s.focused)
  const conversations = useStore(s => s.conversations)
  const loaded = useStore(s => s.convLoaded)
  const conn = useStore(s => s.conn)
  const elsewhere = useStore(s => s.elsewhere)
  const [filter, setFilter] = useState<Filter>('all')
  // Agent filter: several can be selected; empty means all. Remembered per viewer.
  const [agents, setAgents] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(AGENTS_KEY) ?? '[]') } catch { return [] } })
  useEffect(() => { try { localStorage.setItem(AGENTS_KEY, JSON.stringify(agents)) } catch { /* no storage */ } }, [agents])
  const toggleAgent = (name: string) => setAgents(a => (a.includes(name) ? a.filter(x => x !== name) : [...a, name]))

  const { shown, counts, byAgent } = useMemo(() => {
    const now = Date.now() / 1000
    const list: Row[] = Object.values(conversations).map((c: Conversation) => {
      const pane = panes.find(p => p.sessionId === c.id)
      const status = convStatus(c, pane)
      return { id: c.id, profile: c.profile, title: c.title || pane?.title || c.preview || t('sidebar.untitled'), snippet: c.preview,
        ts: status === 'working' || status === 'needs' ? now : c.lastActive, status, paneKey: pane?.key }
    })
    for (const p of panes) {
      if (!p.sessionId || conversations[p.sessionId]) continue
      list.push({ id: p.sessionId, profile: p.profile, title: p.title, snippet: '', ts: now, status: convStatus(undefined, p), paneKey: p.key })
    }
    const active = (r: Row) => r.status === 'working' || r.status === 'needs'
    const byAgent = new Map<string, number>()
    for (const r of list) byAgent.set(r.profile, (byAgent.get(r.profile) ?? 0) + 1)
    const inAgents = list.filter(r => !agents.length || agents.includes(r.profile))
    return {
      byAgent,
      counts: { active: inAgents.filter(active).length, new: inAgents.filter(r => r.status === 'new').length },
      shown: inAgents.filter(r => filter === 'all' || (filter === 'active' ? active(r) : r.status === 'new')).sort((a, b) => b.ts - a.ts)
    }
  }, [conversations, panes, filter, agents])
  // Agents with conversations first (most first); a selected agent always stays visible.
  const agentChips = useMemo(() => profiles
    .map(p => ({ name: p.name, n: byAgent.get(p.name) ?? 0 }))
    .filter(a => a.n > 0 || agents.includes(a.name))
    .sort((a, b) => b.n - a.n), [profiles, byAgent, agents])

  const name = (p: string) => displayName(p, profiles.find(x => x.name === p)?.display_name)

  return (
    <nav className="side" aria-label={t('sidebar.conversations')}>
      <div className="side-brand" data-tauri-drag-region>
        <Mark size={20} />
        <span className="side-word">atalaya</span>
        <span className={`conn conn-${conn}`} title={conn === 'open' ? t('sidebar.connOpen') : conn === 'error' ? t('sidebar.connError') : t('sidebar.connConnecting')} />
        <span style={{ flex: 1 }} />
        <button className="at-icon-btn" aria-label={t('sidebar.hide')} title={t('sidebar.hideTitle')} onClick={() => actions.toggleSidebar(false)}>
          <PanelLeftClose size={16} strokeWidth={1.5} />
        </button>
      </div>

      <button className="side-search" onClick={() => actions.openSwitcher()}>
        <Search size={16} strokeWidth={1.5} /><span>{t('sidebar.search')}</span><Kbd keys={['⌘', 'K']} />
      </button>

      <div className="side-section">
        <span className="at-label">{t('sidebar.conversations')}</span>
      </div>
      <div className="side-filters" role="tablist" aria-label={t('sidebar.filterLabel')}>
        {([['all', t('sidebar.all'), 0], ['active', t('sidebar.active'), counts.active], ['new', t('sidebar.unread'), counts.new]] as const).map(([k, label, n]) => (
          <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'is-on' : ''} onClick={() => setFilter(k)}>
            {label}{n ? <span className="side-filter-n">{n}</span> : null}
          </button>
        ))}
      </div>
      {agentChips.length > 1 && (
        <div className="side-agents" role="group" aria-label={t('sidebar.agentFilter')}>
          <button className={`side-agent${agents.length === 0 ? ' is-on' : ''}`} aria-pressed={agents.length === 0} onClick={() => setAgents([])}>{t('sidebar.allAgents')}</button>
          {agentChips.map(a => (
            <button key={a.name} className={`side-agent${agents.includes(a.name) ? ' is-on' : ''}`} aria-pressed={agents.includes(a.name)} onClick={() => toggleAgent(a.name)}>
              <Orb orb={orbOf(a.name)} size="xs" />{name(a.name)}<span className="side-filter-n">{a.n}</span>
            </button>
          ))}
        </div>
      )}

      <div className="side-list">
        {!loaded && <div className="side-empty">{t('sidebar.loading')}</div>}
        {loaded && shown.length === 0 && (
          <div className="side-empty">{filter === 'active' ? t('sidebar.emptyActive') : filter === 'new' ? t('sidebar.emptyUnread') : agents.length ? t('sidebar.emptyAgents') : t('sidebar.emptyAll')}</div>
        )}
        {shown.map(r => (
          <ConversationRow key={r.id} agent={name(r.profile)} orb={orbOf(r.profile)} title={r.title} snippet={r.snippet}
            time={r.status === 'working' || r.status === 'needs' ? '' : agoShort(r.ts)} status={r.status}
            selected={!!r.paneKey && r.paneKey === focused} open={!!r.paneKey || !!elsewhere[r.id]} openLabel={!r.paneKey && elsewhere[r.id] ? t('ds.openElsewhere') : undefined}
            onClick={() => (r.paneKey ? actions.focus(r.paneKey) : actions.openExisting(r.profile, { id: r.id, title: r.title }))} />
        ))}
      </div>
    </nav>
  )
}
