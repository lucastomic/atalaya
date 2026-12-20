import { useEffect, useRef, useState } from 'react'
import { Inbox, LogOut, Moon, PanelLeftOpen, Sun, AppWindow } from 'lucide-react'
import { actions, useStore } from './lib/store'
import { displayName, orbOf, shortRole } from './lib/agents'
import { convStatus } from './lib/status'
import { Sidebar } from './components/Sidebar'
import { PaneView } from './components/PaneView'
import { Launcher, Switcher } from './components/Launcher'
import { InboxRail } from './components/InboxRail'
import { Viewer } from './components/Viewer'
import { Login } from './components/Login'
import { AgentChip, Button, Greeting, Mark, type Status } from './ui/ds'
import { canOpenWindows, isDesktop, isMainWindow, setDockBadge } from './lib/desktop'
import { t, tn } from './lib/i18n'
import { tile } from './lib/layout'

const RANK: Record<Status, number> = { needs: 4, working: 3, error: 2, new: 1, ready: 0 }

export function App() {
  const theme = useStore(s => s.theme)
  const paneKeys = useStore(s => s.panes.map(p => p.key).join('|'))
  const panes = useStore(s => s.panes)
  const launcher = useStore(s => s.launcher.open)
  const switcher = useStore(s => s.switcher)
  const conn = useStore(s => s.conn)
  const connError = useStore(s => s.connError)
  const profiles = useStore(s => s.profiles)
  const inboxOpen = useStore(s => s.inboxOpen)
  const sidebarOpen = useStore(s => s.sidebarOpen)
  const viewerOpen = useStore(s => s.viewer.tabs.length > 0)
  const conversations = useStore(s => s.conversations)
  const orphan = useStore(s => s.orphanAsks.length)
  const userName = useStore(s => s.userName)
  const lang = useStore(s => s.lang)
  const team = useStore(s => s.team)
  const needsLogin = useStore(s => s.needsLogin)
  const keys = paneKeys ? paneKeys.split('|') : []

  const working = panes.filter(p => p.status === 'working').length + Object.values(conversations).filter(c => c.running && !panes.some(p => p.sessionId === c.id)).length
  const needs = panes.reduce((n, p) => n + p.asks.length, 0) + orphan
  const unread = Object.values(conversations).filter(c => c.unread).length + panes.filter(p => p.unread && !(p.sessionId && conversations[p.sessionId]?.unread)).length

  useEffect(() => { actions.init() }, [])
  useEffect(() => { document.documentElement.dataset.theme = theme }, [theme])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  useEffect(() => { if (isDesktop()) document.documentElement.classList.add('is-desktop') }, [])
  // Dock: what needs you wins; otherwise, unread replies.
  // One Dock icon for every window: the main one adds up the approvals waiting in the others.
  const remoteNeeds = useStore(s => Object.values(s.remoteNeeds).reduce((a, b) => a + b, 0))
  useEffect(() => { if (isMainWindow()) setDockBadge(needs + remoteNeeds || unread) }, [needs, remoteNeeds, unread])

  // Dropping files anywhere in the window: never let the browser open the file.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
    const over = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy' } }
    const drop = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); actions.dropFiles(Array.from(e.dataTransfer?.files ?? [])) }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop) }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      const k = e.key.toLowerCase()
      const f = useStore.getState().focused
      if (e.code === 'KeyN' && e.altKey) { if (canOpenWindows()) { e.preventDefault(); actions.newWindow() } }
      else if (k === 'n') { e.preventDefault(); actions.openLauncher(e.shiftKey) }
      else if (k === 'k') { e.preventDefault(); actions.openSwitcher() }
      else if (k === 'i') { e.preventDefault(); actions.toggleInbox() }
      else if (k === 'b') { e.preventDefault(); actions.toggleSidebar() }
      else if (k === 'w' && f) { e.preventDefault(); actions.close(f) }
      else if (k === '.' && f) { e.preventDefault(); void actions.interrupt(f) }
      else if (/^[1-6]$/.test(k)) { e.preventDefault(); actions.focusIndex(Number(k) - 1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    document.title = needs ? `(${needs}) Atalaya` : working ? t('app.titleWorking', { n: working }) : 'Atalaya'
  }, [needs, working])

  const agentStatus = (name: string): Status | undefined => {
    let best: Status | undefined
    for (const p of panes) if (p.profile === name) { const s = convStatus(undefined, p); if (!best || RANK[s] > RANK[best]) best = s }
    return best
  }

  const workingText = working ? tn('app.working', working) : ''
  const needsText = needs ? tn('app.needs', needs) : ''

  if (needsLogin) return <Login />

  return (
    <div className="app" key={lang}>
      {sidebarOpen && <Sidebar />}
      <div className="main">
        <header className="top" data-tauri-drag-region>
          {!sidebarOpen && <>
            <button className="at-icon-btn" onClick={() => actions.toggleSidebar(true)} aria-label={t('app.showSidebar')} title={t('app.showSidebarTitle')}><PanelLeftOpen size={16} strokeWidth={1.5} /></button>
            <Mark size={18} />
          </>}
          <div className="chips" data-tauri-drag-region role="toolbar" aria-label={t('app.agentsToolbar')}>
            {profiles.map(p => (
              <AgentChip key={p.name} name={displayName(p.name, p.display_name)} orb={orbOf(p.name)} status={agentStatus(p.name)}
                count={panes.filter(x => x.profile === p.name).length}
                title={t('app.chipTitle', { name: displayName(p.name, p.display_name), role: shortRole(p.description) })} onClick={() => actions.openNew(p.name)} />
            ))}
          </div>
          <div className="top-actions">
            {team && (
              <div className="team-user" title={t('team.loggedInAs', { name: team.displayName })}>
                <span className="team-user-name">{team.displayName}</span>
                <button className="at-icon-btn" onClick={() => void actions.logout()} aria-label={t('team.logout')} title={t('team.logout')}><LogOut size={16} strokeWidth={1.5} /></button>
              </div>
            )}
            <div className="theme-toggle" role="group" aria-label={t('app.theme')}>
              <button className={theme === 'light' ? 'is-on' : ''} aria-label={t('app.themeLight')} aria-pressed={theme === 'light'} onClick={() => actions.setTheme('light')}><Sun size={16} strokeWidth={1.5} /></button>
              <button className={theme === 'dark' ? 'is-on' : ''} aria-label={t('app.themeDark')} aria-pressed={theme === 'dark'} onClick={() => actions.setTheme('dark')}><Moon size={16} strokeWidth={1.5} /></button>
            </div>
            <button className={`inbox-toggle${inboxOpen ? ' is-on' : ''}`} onClick={() => actions.toggleInbox()} aria-pressed={inboxOpen}
              aria-label={`${t(inboxOpen ? 'app.hideInbox' : 'app.showInbox')}${needs ? `, ${needsText}` : ''}`} title={`${t(inboxOpen ? 'app.hideInbox' : 'app.showInbox')} (⌘I)`}>
              <Inbox size={16} strokeWidth={1.5} />
              {needs > 0 ? <span className="count-fuego">{needs}</span> : unread > 0 ? <span className="count-neutral">{unread}</span> : null}
            </button>
            {canOpenWindows() && (
              <button className="at-icon-btn" onClick={() => actions.newWindow()} aria-label={t('app.newWindow')} title={t('app.newWindowTitle')}><AppWindow size={16} strokeWidth={1.5} /></button>
            )}
            <Button variant="primary" shortcut={['⌘', 'N']} onClick={() => actions.openLauncher()} disabled={conn !== 'open'}>{t('app.newSession')}</Button>
          </div>
        </header>

        <div className="body">
          {keys.length === 0 ? (
            <div className="home">
              <Greeting text={`${greeting()}${userName ? `, ${userName}` : ''}.`} summary={workingText || needsText
                ? <>{workingText}{workingText && needsText ? ' · ' : ''}{needsText && <b>{needsText}</b>}</>
                : <>{t('app.homeHint')}</>} />
            </div>
          ) : (
            <PaneGrid keys={keys} />
          )}
          {viewerOpen && <Viewer />}
          {inboxOpen && <InboxRail />}
        </div>
      </div>
      {launcher && <Launcher />}
      {switcher && <Switcher />}
      {conn !== 'open' && (
        <div className={`banner${conn === 'error' ? ' is-error' : ''}`} role="status">
          {conn === 'error' ? t('app.connLost', { error: connError ?? t('app.unknownError') }) : t('app.connecting')}
        </div>
      )}
    </div>
  )
}

function PaneGrid({ keys }: { keys: string[] }) {
  const ref = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const { columns, rows, spans } = tile(keys.length, width)
  return (
    <main ref={ref} className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {keys.map((k, i) => <PaneView key={k} paneKey={k} index={i} span={spans[i]} />)}
    </main>
  )
}

function greeting() {
  const h = new Date().getHours()
  return t(h < 6 ? 'app.goodEvening' : h < 14 ? 'app.goodMorning' : h < 21 ? 'app.goodAfternoon' : 'app.goodEvening')
}
