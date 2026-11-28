import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { actions, useStore } from '../lib/store'
import { displayName, orbOf, shortRole } from '../lib/agents'
import { agoShort, convStatus } from '../lib/status'
import { Kbd, Orb, StatusDot } from '../ui/ds'
import { t, tn } from '../lib/i18n'

function useListKeys(length: number, onPick: (i: number, meta: boolean) => void, onClose: () => void) {
  const [sel, setSel] = useState(0)
  const clamp = Math.min(sel, Math.max(length - 1, 0))
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(clamp + 1, length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(clamp - 1, 0)) }
    else if (e.key === 'Enter' && length) { e.preventDefault(); onPick(clamp, e.metaKey || e.ctrlKey) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }
  return { sel: clamp, setSel, onKeyDown }
}

/** ⌘N: type the first letters of the agent and ↵ opens the session in a new pane. */
export function Launcher() {
  const profiles = useStore(s => s.profiles)
  const panes = useStore(s => s.panes)
  const replace = useStore(s => s.launcher.replace)
  const waiting = useStore(s => (s.droppedFiles?.key === null ? s.droppedFiles.files.length : 0))
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    if (!t) return profiles
    const starts = profiles.filter(p => p.name.startsWith(t) || (p.display_name ?? '').toLowerCase().startsWith(t))
    const rest = profiles.filter(p => !starts.includes(p) && (p.name.includes(t) || (p.description ?? '').toLowerCase().includes(t)))
    return [...starts, ...rest]
  }, [q, profiles])
  const keys = useListKeys(list.length, (i, meta) => actions.openNew(list[i].name, meta || replace), actions.closeLauncher)

  return (
    <div className="scrim" onMouseDown={actions.closeLauncher}>
      <div className="at-picker palette" role="dialog" aria-label={t('launcher.newSession')} onMouseDown={e => e.stopPropagation()}>
        <label className="at-picker-input">
          <span className="at-picker-prompt">{replace ? t('launcher.replacePane') : waiting ? tn('launcher.attach', waiting) : t('launcher.newSessionWith')}</span>
          <input className="palette-input" autoFocus value={q} aria-label={t('launcher.agent')} onChange={e => { setQ(e.target.value); keys.setSel(0) }} onKeyDown={keys.onKeyDown} />
          <Kbd keys={['⌘', 'N']} />
        </label>
        <ul className="at-picker-list" role="listbox">
          {list.map((p, i) => {
            const live = panes.filter(x => x.profile === p.name).length
            return (
              <li key={p.name} role="option" aria-selected={i === keys.sel} className={`at-picker-item${i === keys.sel ? ' is-active' : ''}`}
                onMouseEnter={() => keys.setSel(i)} onClick={e => actions.openNew(p.name, e.metaKey || replace)}>
                <Orb orb={orbOf(p.name)} size="sm" />
                <span className="at-picker-name">{displayName(p.name, p.display_name)}</span>
                <span className="at-picker-role">{shortRole(p.description) || p.model || ''}</span>
                {live > 0 && i !== keys.sel && <span className="palette-meta">{tn('launcher.open', live)}</span>}
                {i === keys.sel && <Kbd keys={['↵']} />}
              </li>
            )
          })}
          {list.length === 0 && <li className="palette-empty">{t('launcher.noAgent')}</li>}
        </ul>
        <div className="palette-foot"><span><Kbd keys={['↑', '↓']} /> {t('launcher.move')}</span><span><Kbd keys={['↵']} /> {t('launcher.newPane')}</span><span><Kbd keys={['⌘', '↵']} /> {t('launcher.replaceActive')}</span></div>
      </div>
    </div>
  )
}

/** ⌘K: search across all conversations of all agents. */
export function Switcher() {
  const conversations = useStore(s => s.conversations)
  const panes = useStore(s => s.panes)
  const profiles = useStore(s => s.profiles)
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return Object.values(conversations)
      .filter(c => !t || `${c.profile} ${c.title} ${c.preview}`.toLowerCase().includes(t))
      .map(c => ({ c, pane: panes.find(p => p.sessionId === c.id) }))
      .sort((a, b) => b.c.lastActive - a.c.lastActive)
      .slice(0, 60)
  }, [q, conversations, panes])
  const keys = useListKeys(list.length, (i, meta) => actions.openExisting(list[i].c.profile, { id: list[i].c.id, title: list[i].c.title }, meta), actions.closeSwitcher)

  return (
    <div className="scrim" onMouseDown={actions.closeSwitcher}>
      <div className="at-picker palette palette-wide" role="dialog" aria-label={t('launcher.searchConversation')} onMouseDown={e => e.stopPropagation()}>
        <label className="at-picker-input">
          <Search size={16} strokeWidth={1.5} className="palette-icon" />
          <input className="palette-input" autoFocus value={q} placeholder={t('launcher.searchPlaceholder')} aria-label={t('launcher.search')}
            onChange={e => { setQ(e.target.value); keys.setSel(0) }} onKeyDown={keys.onKeyDown} />
          <Kbd keys={['⌘', 'K']} />
        </label>
        <ul className="at-picker-list" role="listbox">
          {list.map(({ c, pane }, i) => {
            const st = convStatus(c, pane)
            return (
              <li key={c.id} role="option" aria-selected={i === keys.sel} className={`at-picker-item${i === keys.sel ? ' is-active' : ''}`}
                onMouseEnter={() => keys.setSel(i)} onClick={e => actions.openExisting(c.profile, { id: c.id, title: c.title }, e.metaKey)}>
                <Orb orb={orbOf(c.profile)} size="sm" status={st === 'needs' ? 'needs' : null} />
                <span className="palette-col">
                  <span className="palette-title">{c.title || c.preview || t('launcher.untitled')}</span>
                  <span className="palette-sub">{displayName(c.profile, profiles.find(p => p.name === c.profile)?.display_name)}{c.preview ? ` · ${c.preview}` : ''}</span>
                </span>
                {st !== 'ready' ? <StatusDot status={st} /> : <span className="palette-meta">{pane ? t('launcher.isOpen') : agoShort(c.lastActive)}</span>}
              </li>
            )
          })}
          {list.length === 0 && <li className="palette-empty">{t('launcher.noMatch')}</li>}
        </ul>
        <div className="palette-foot"><span><Kbd keys={['↵']} /> {t('launcher.openNewPane')}</span><span><Kbd keys={['⌘', '↵']} /> {t('launcher.replaceActive')}</span></div>
      </div>
    </div>
  )
}
