import { RefreshCw } from 'lucide-react'
import { actions, useStore, type Ask } from '../lib/store'
import { displayName, orbOf } from '../lib/agents'
import { agoShort } from '../lib/status'
import { Button, InboxItem, Orb, StatusDot } from '../ui/ds'

function askText(a: Ask, agent: string) {
  if (a.method === 'approval') return a.params?.description || `${agent} quiere ejecutar un comando en la VPS.`
  if (a.method === 'clarify') return a.params?.questions?.[0]?.question ?? `${agent} tiene una pregunta.`
  return a.method === 'secret' ? `${agent} necesita ${a.params?.env_var ?? 'un secreto'}.` : `${agent} pide la contraseña de sudo.`
}

function nextRun(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(+d)) return ''
  const today = new Date().toDateString() === d.toDateString()
  return (today ? '' : d.toLocaleDateString('es-ES', { weekday: 'short' }) + ' ') + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
}

/** Barra derecha (⌘I): la bandeja de avisos. */
export function InboxRail() {
  const panes = useStore(s => s.panes)
  const orphan = useStore(s => s.orphanAsks)
  const cron = useStore(s => s.cron)
  const profiles = useStore(s => s.profiles)
  const conversations = useStore(s => s.conversations)
  const name = (p: string) => displayName(p, profiles.find(x => x.name === p)?.display_name)

  const asks = panes.flatMap(p => p.asks.map(a => ({ a, pane: p })))
  const unreadOpen = panes.filter(p => p.unread)
  const unreadClosed = Object.values(conversations).filter(c => c.unread && !panes.some(p => p.sessionId === c.id)).sort((a, b) => b.lastActive - a.lastActive)
  const working = panes.filter(p => p.status === 'working')
  const runningClosed = Object.values(conversations).filter(c => c.running && !panes.some(p => p.sessionId === c.id))

  return (
    <aside className="inbox" aria-label="Bandeja">
      <h2 className="title inbox-title">Bandeja</h2>

      <section className="inbox-section">
        <span className="at-label">Te necesitan · {asks.length + orphan.length}</span>
        {asks.length + orphan.length === 0 && <p className="inbox-calm">Nada pendiente.</p>}
        {asks.map(({ a, pane }) => (
          <InboxItem key={String(a.rpcId)} kind={a.method === 'approval' ? 'approval' : 'question'} agent={name(pane.profile)} orb={orbOf(pane.profile)}
            text={askText(a, name(pane.profile))} detail={a.method === 'approval' ? a.params?.command : undefined}>
            {a.method === 'approval' && <Button variant="primary" size="sm" onClick={() => actions.answer(a, { choice: 'once' }, pane.key)}>Aprobar</Button>}
            {a.method === 'approval' && <Button size="sm" onClick={() => actions.answer(a, { choice: 'deny' }, pane.key)}>Rechazar</Button>}
            <Button size="sm" variant="ghost" onClick={() => actions.focus(pane.key)}>{a.method === 'approval' ? 'Ver' : 'Responder'}</Button>
          </InboxItem>
        ))}
        {orphan.map(a => (
          <InboxItem key={String(a.rpcId)} kind={a.method === 'approval' ? 'approval' : 'question'} agent="Sesión no abierta" orb={10}
            text={askText(a, 'Un agente')} detail={a.params?.command}>
            {a.method === 'approval' && <>
              <Button variant="primary" size="sm" onClick={() => actions.answer(a, { choice: 'once' })}>Aprobar</Button>
              <Button size="sm" onClick={() => actions.answer(a, { choice: 'deny' })}>Rechazar</Button>
            </>}
          </InboxItem>
        ))}
      </section>

      {unreadOpen.length + unreadClosed.length > 0 && (
        <section className="inbox-section">
          <span className="at-label">Respuestas nuevas · {unreadOpen.length + unreadClosed.length}</span>
          <div className="inbox-list">
            {unreadOpen.map(p => (
              <button key={p.key} className="inbox-row" onClick={() => actions.focus(p.key)}>
                <Orb orb={orbOf(p.profile)} size="sm" /><span className="inbox-row-text">{p.title}</span><StatusDot status="new" hideLabel />
              </button>
            ))}
            {unreadClosed.slice(0, 10).map(c => (
              <button key={c.id} className="inbox-row" onClick={() => actions.openExisting(c.profile, { id: c.id, title: c.title })}>
                <Orb orb={orbOf(c.profile)} size="sm" /><span className="inbox-row-text">{c.title || c.preview || 'Sin título'}</span><span className="at-row-time">{agoShort(c.lastActive)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {working.length + runningClosed.length > 0 && (
        <section className="inbox-section">
          <span className="at-label">Trabajando · {working.length + runningClosed.length}</span>
          <div className="inbox-list">
            {working.map(p => (
              <button key={p.key} className="inbox-row" onClick={() => actions.focus(p.key)}>
                <Orb orb={orbOf(p.profile)} size="sm" /><span className="inbox-row-agent">{name(p.profile)}</span><span className="inbox-row-text muted">{p.title}</span><StatusDot status="working" hideLabel />
              </button>
            ))}
            {runningClosed.map(c => (
              <button key={c.id} className="inbox-row" onClick={() => actions.openExisting(c.profile, { id: c.id, title: c.title })}>
                <Orb orb={orbOf(c.profile)} size="sm" /><span className="inbox-row-agent">{name(c.profile)}</span><span className="inbox-row-text muted">{c.title || c.preview}</span><StatusDot status="working" hideLabel />
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="inbox-section">
        <span className="at-label inbox-label-row">
          <span style={{ flex: 1 }}>Programadas{cron ? ` · ${cron.length}` : ''}</span>
          <button className="at-icon-btn" aria-label="Actualizar" title="Actualizar" onClick={() => actions.refresh()}><RefreshCw size={14} strokeWidth={1.5} /></button>
        </span>
        {cron === null && <p className="inbox-calm">Cargando…</p>}
        {cron?.length === 0 && <p className="inbox-calm">No hay tareas programadas.</p>}
        {!!cron?.length && (
          <div className="inbox-list">
            {cron.map(j => (
              <div key={j.job_id} className="inbox-row is-static" title={`${j.schedule} · última ejecución: ${j.last_status ?? '–'}`}>
                <Orb orb={orbOf(j.profile)} size="sm" />
                <span className="inbox-row-text">{j.name}<span className="inbox-row-sub">{name(j.profile)} · {j.schedule}{j.enabled === false || j.state === 'paused' ? ' · en pausa' : ''}</span></span>
                <span className="cron-next">{nextRun(j.next_run_at)}</span>
                {j.last_status && j.last_status !== 'ok' && <span className="cron-fail">Falló</span>}
              </div>
            ))}
          </div>
        )}
      </section>
    </aside>
  )
}
