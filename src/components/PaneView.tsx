import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Bot, Check, ChevronDown, ChevronRight, Clock3, FileText, Paperclip, Square, SquareTerminal, X } from 'lucide-react'
import { actions, MAX_ATTACHMENT, useStore, type Ask, type Item, type Pane, type ToolCall as Tool, type Subagent, type BgProcess, type WorkStatus } from '../lib/store'
import { displayName, orbOf, shortRole } from '../lib/agents'
import { convStatus } from '../lib/status'
import { extractMedia, fileUrl } from '../lib/files'
import { Markdown } from './Markdown'
import { canOpenWindows } from '../lib/desktop'
import { Attachments } from './Attachments'
import { Button, Orb, PanelHeader, StatusDot, ToolCall } from '../ui/ds'
import { ModelPicker } from './ModelPicker'
import { modelLabel } from '../lib/models'
import { t, tn } from '../lib/i18n'

const PAGE = 120

export function PaneView({ paneKey, index, span = 1 }: { paneKey: string; index: number; span?: number }) {
  const pane = useStore(s => s.panes.find(p => p.key === paneKey))
  const focused = useStore(s => s.focused === paneKey)
  const profile = useStore(s => s.profiles.find(p => p.name === pane?.profile))
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [showAll, setShowAll] = useState(false)
  const [pending, setPending] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const addFiles = (files: File[]) => { if (files.length) setPending(p => [...p, ...files].slice(0, 10)) }
  const dropped = useStore(s => s.droppedFiles?.key === paneKey)
  useEffect(() => { if (dropped) addFiles(actions.takeDroppedFiles(paneKey)) }, [dropped, paneKey])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  })

  if (!pane) return null
  const name = displayName(pane.profile, profile?.display_name)
  const orb = orbOf(pane.profile)
  const status = convStatus(undefined, pane)
  const items = showAll ? pane.items : pane.items.slice(-PAGE)
  const hidden = pane.items.length - items.length
  const streaming = (() => { const l = pane.items[pane.items.length - 1]; return l?.kind === 'assistant' && l.streaming })()

  return (
    <section className={`pane${focused ? ' is-active' : ''}${dragging ? ' is-drop' : ''}`} aria-label={`${name} — ${pane.title}`} style={{ gridColumn: `span ${span}` }} onMouseDown={() => actions.focus(pane.key)}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
      onDrop={e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); setDragging(false); addFiles(Array.from(e.dataTransfer.files)); actions.focus(pane.key) }}>
      {dragging && <div className="drop-hint">{t('pane.dropToAttach', { name })}</div>}
      <PanelHeader agent={name} orb={orb} title={pane.title} status={status} index={index + 1} active={focused}
        onInterrupt={() => actions.interrupt(pane.key)} onClose={() => actions.close(pane.key)}
        onDetach={canOpenWindows() && pane.sessionId ? () => actions.moveToWindow(pane.key) : undefined} />

      <div className="transcript" ref={scroller} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        {pane.items.length === 0 && pane.status !== 'loading' && !pane.error && (
          <div className="pane-empty">
            <Orb orb={orb} size="lg" />
            <div className="heading">{name}</div>
            <div className="pane-empty-role">{shortRole(profile?.description) || t('pane.readyToWork')}</div>
          </div>
        )}
        {pane.status === 'loading' && pane.items.length === 0 && <div className="pane-note"><StatusDot status="working" label={t('pane.opening')} /></div>}
        {pane.error && <div className="notice is-error">{pane.error}</div>}
        {hidden > 0 && <Button size="sm" variant="ghost" className="older" onClick={() => setShowAll(true)}>{t('pane.earlier', { n: hidden })}</Button>}
        {items.map(item => <ItemView key={item.id} item={item} profile={pane.profile} />)}
        {pane.status === 'working' && !streaming && (
          <div className="pane-note"><StatusDot status="working" label={pane.thinking && pane.thinking !== '…' ? pane.thinking : t('pane.thinking')} /></div>
        )}
        {pane.asks.map(a => <AskView key={String(a.rpcId)} ask={a} paneKey={pane.key} agent={name} />)}
        {pane.modelConfirm && (
          <div className="model-confirm">
            <p className="ask-text">{t('pane.modelConfirmBefore')}<b>{modelLabel(pane.modelConfirm.model)}</b>{t('pane.modelConfirmAfter')}</p>
            <p className="model-confirm-note">{pane.modelConfirm.message}</p>
            <div className="ask-actions">
              <Button size="sm" variant="primary" onClick={() => actions.setModel(pane.key, pane.modelConfirm!.model, pane.modelConfirm!.provider, true)}>{t('pane.changeModel')}</Button>
              <Button size="sm" variant="ghost" onClick={() => actions.cancelModelChange(pane.key)}>{t('pane.cancel')}</Button>
            </div>
          </div>
        )}
      </div>

      <Composer pane={pane} name={name} focused={focused} pending={pending} setPending={setPending} addFiles={addFiles} />
    </section>
  )
}

const ItemView = memo(function ItemView({ item, profile }: { item: Item; profile: string }) {
  switch (item.kind) {
    case 'user': return (
      <div className="msg-user-wrap">
        {item.attachments?.length ? (
          <div className="sent-atts">{item.attachments.map((a, i) => {
            const open = a.path ? () => actions.openFile(a.path!, profile) : undefined
            if (a.kind === 'image' && (a.preview || a.path)) {
              return <button key={i} type="button" className="sent-img-btn" onClick={open} disabled={!open} title={a.name}>
                <img className="sent-img" src={a.preview ?? fileUrl(a.path!, profile)} alt={a.name} />
              </button>
            }
            return <button key={i} type="button" className="att-chip sent" onClick={open} disabled={!open} title={a.path ? t('pane.openInViewerTitle', { name: a.name }) : a.name}>
              <FileText size={14} strokeWidth={1.5} /><span className="att-chip-name">{a.name}</span>
            </button>
          })}</div>
        ) : null}
        {item.text && <div className="msg-user">{item.text}</div>}
      </div>
    )
    case 'assistant': {
      const { text, files } = extractMedia(item.text)
      return (
        <div className="msg-agent">
          {text && <Markdown text={text} profile={profile} />}
          {item.streaming && <span className="caret" />}
          <Attachments files={files} profile={profile} />
        </div>
      )
    }
    case 'tools': return <Tools tools={item.tools} />
    case 'notice': return <div className={`notice${item.tone === 'error' ? ' is-error' : ''}`}>{item.text}</div>
  }
})

/** Tools are folded into one line: name in mono, summary in one sentence. */
function Tools({ tools }: { tools: Tool[] }) {
  const running = tools.filter(t => !t.done)
  const secs = tools.reduce((s, t) => s + (t.duration ?? 0), 0)
  const last = running[running.length - 1] ?? tools[tools.length - 1]
  const names = [...new Set(tools.map(t => t.name))]
  const summary = running.length
    ? (last.preview || t('pane.toolRunning'))
    : `${tools.length === 1 ? (tools[0].summary || t('pane.toolDone')) : `${tn('pane.tools', tools.length)} · ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`}${secs >= 1 ? ` · ${Math.round(secs)} s` : ''}`
  const output = tools.map(t => `${t.done ? '✓' : '…'} ${t.name}${t.duration ? ` (${t.duration.toFixed(1)} s)` : ''}${t.summary || t.preview ? `\n  ${(t.summary || t.preview || '').replace(/\n/g, '\n  ')}` : ''}`).join('\n')
  return <ToolCall name={last.name} summary={summary} output={output} running={running.length > 0} />
}

const CHOICE: Record<string, () => string> = { once: () => t('pane.choiceOnce'), session: () => t('pane.choiceSession'), always: () => t('pane.choiceAlways'), deny: () => t('pane.choiceDeny') }

function AskView({ ask, paneKey, agent }: { ask: Ask; paneKey: string; agent: string }) {
  const [value, setValue] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const p = ask.params ?? {}

  if (ask.method === 'approval') {
    const choices: string[] = p.choices ?? ['once', ...(p.allow_session !== false ? ['session'] : []), ...(p.allow_permanent ? ['always'] : []), 'deny']
    return (
      <div className="ask">
        <div className="ask-head"><StatusDot status="needs" /><span className="ask-kind at-label">{t('pane.approval')}{p.tool_name ? ` · ${p.tool_name}` : ''}</span></div>
        <p className="ask-text">{p.description || t('pane.approvalText', { agent })}</p>
        {p.command && <pre className="at-code">{p.command}</pre>}
        <div className="ask-actions">
          {choices.map(c => (
            <Button key={c} size="sm" variant={c === 'once' ? 'primary' : c === 'deny' ? 'ghost' : 'quiet'} onClick={() => actions.answer(ask, { choice: c }, paneKey)}>{CHOICE[c]?.() ?? c}</Button>
          ))}
        </div>
      </div>
    )
  }

  if (ask.method === 'clarify') {
    const qs: { qid: string; question: string; choices?: string[] }[] = p.questions ?? []
    return (
      <div className="ask">
        <div className="ask-head"><StatusDot status="needs" /><span className="ask-kind at-label">{t('pane.question')}</span></div>
        <p className="ask-text">{qs.length > 1 ? t('pane.clarifyMany', { agent, n: qs.length }) : t('pane.clarifyOne', { agent })}</p>
        {qs.map(q => (
          <div key={q.qid} className="ask-q">
            <div>{q.question}</div>
            {q.choices?.length ? (
              <div className="ask-actions">{q.choices.map(c => (
                <Button key={c} size="sm" variant={answers[q.qid] === c ? 'primary' : 'quiet'} onClick={() => setAnswers(a => ({ ...a, [q.qid]: c }))}>{c}</Button>
              ))}</div>
            ) : (
              <input className="field" type="text" value={answers[q.qid] ?? ''} onChange={e => setAnswers(a => ({ ...a, [q.qid]: e.target.value }))} placeholder={t('pane.yourAnswer')} aria-label={q.question} />
            )}
          </div>
        ))}
        <div className="ask-actions">
          <Button size="sm" variant="primary" onClick={() => actions.answer(ask, { answers, outcome: 'submitted' }, paneKey)}>{t('pane.answer')}</Button>
          <Button size="sm" variant="ghost" onClick={() => actions.answer(ask, { outcome: 'cancelled' }, paneKey)}>{t('pane.skip')}</Button>
        </div>
      </div>
    )
  }

  const isSecret = ask.method === 'secret'
  return (
    <form className="ask" onSubmit={e => { e.preventDefault(); actions.answer(ask, { value }, paneKey) }}>
      <div className="ask-head"><StatusDot status="needs" /><span className="ask-kind at-label">{isSecret ? t('pane.secret') : t('pane.password')}</span></div>
      <p className="ask-text">{isSecret ? t('pane.secretNeeds', { agent, secret: p.env_var ?? t('pane.aSecret') }) : t('pane.sudoAsk', { agent })}</p>
      {(p.prompt || p.command) && <pre className="at-code">{p.prompt ?? p.command}</pre>}
      <input className="field" type="password" value={value} onChange={e => setValue(e.target.value)} autoFocus aria-label={isSecret ? t('pane.secret') : t('pane.password')} />
      <div className="ask-actions">
        <Button size="sm" variant="primary" type="submit">{t('pane.send')}</Button>
        <Button size="sm" variant="ghost" onClick={() => actions.answer(ask, { value: '' }, paneKey)}>{t('pane.reject')}</Button>
      </div>
    </form>
  )
}

const fmtSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`

function Composer({ pane, name, focused, pending, setPending, addFiles }: {
  pane: Pane; name: string; focused: boolean; pending: File[]; setPending: (f: File[]) => void; addFiles: (f: File[]) => void
}) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const ready = !!pane.sessionId && pane.status !== 'loading'
  const busy = pane.status === 'working' || pane.status === 'approval'
  const previews = useMemo(() => pending.map(f => (f.type.startsWith('image/') ? URL.createObjectURL(f) : '')), [pending])
  useEffect(() => () => previews.forEach(u => u && URL.revokeObjectURL(u)), [previews])
  const tooBig = pending.find(f => f.size > MAX_ATTACHMENT)

  useEffect(() => { if (focused && ready) ref.current?.focus() }, [focused, ready])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 200) + 'px'
  }, [text])

  const canSend = ready && !tooBig && (!!text.trim() || pending.length > 0)
  const submit = () => {
    if (!canSend) return
    const msg = text.trim()
    const files = pending
    setText(''); setPending([])
    void actions.send(pane.key, msg, files)
  }

  return (
    <div className="composer">
      {(pane.subagents.length > 0 || pane.processes.length > 0) && <WorkTray pane={pane} />}
      {pane.queued.length > 0 && <QueueTray pane={pane} name={name} />}
      <div className="composer-box" onClick={e => { if (e.target === e.currentTarget) ref.current?.focus() }}>
        {pending.length > 0 && (
          <div className="pending-atts">
            {pending.map((f, i) => (
              <span key={i} className={`att-chip${f.size > MAX_ATTACHMENT ? ' is-error' : ''}`} title={`${f.name} · ${fmtSize(f.size)}`}>
                {previews[i] ? <img src={previews[i]} alt="" /> : <FileText size={14} strokeWidth={1.5} />}
                <span className="att-chip-name">{f.name}</span>
                <span className="att-chip-size">{f.size > MAX_ATTACHMENT ? t('pane.tooBig') : fmtSize(f.size)}</span>
                <button type="button" aria-label={t('pane.remove', { name: f.name })} onClick={() => setPending(pending.filter((_, j) => j !== i))}><X size={12} strokeWidth={1.5} /></button>
              </span>
            ))}
          </div>
        )}
        <label className="at-sr" htmlFor={`msg-${pane.key}`}>{t('pane.messageFor', { name })}</label>
        <textarea id={`msg-${pane.key}`} ref={ref} rows={1} value={text} disabled={!ready}
          placeholder={ready ? (busy ? t('pane.placeholderBusy', { name }) : t('pane.placeholder', { name })) : t('pane.connecting')}
          onChange={e => setText(e.target.value)}
          onPaste={e => { const files = Array.from(e.clipboardData.files); if (files.length) { e.preventDefault(); addFiles(files) } }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
        <span className="composer-bar">
          <input ref={fileInput} type="file" multiple hidden onChange={e => { addFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <button type="button" className="composer-attach" aria-label={t('pane.attach')} title={t('pane.attachTitle')} disabled={!ready} onClick={() => fileInput.current?.click()}>
            <Paperclip size={16} strokeWidth={1.5} />
          </button>
          <ModelPicker pane={pane} />
          <span style={{ flex: 1 }} />
          {busy && <button type="button" className="composer-stop" aria-label={t('pane.interrupt')} title={t('pane.interruptTitle')} onClick={() => actions.interrupt(pane.key)}><Square size={10} fill="currentColor" strokeWidth={0} /></button>}
          <button type="button" className="composer-send" aria-label={t('pane.send')} disabled={!canSend} onClick={submit}><ArrowUp size={16} strokeWidth={2} /></button>
        </span>
      </div>
    </div>
  )
}

/** Messages waiting for the agent to finish its current turn. They run in order; each can be withdrawn. */
const elapsed = (from: number, to: number) => {
  const s = Math.max(0, Math.round((to - from) / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function WorkState({ status }: { status: WorkStatus }) {
  if (status === 'running') return <span className="work-dot is-running" aria-label={t('pane.work.running')} />
  if (status === 'done') return <Check size={12} strokeWidth={2} className="work-ok" aria-label={t('pane.work.done')} />
  return <X size={12} strokeWidth={2} className={status === 'failed' ? 'work-bad' : 'work-muted'} aria-label={t(status === 'failed' ? 'pane.work.failed' : 'pane.work.stopped')} />
}

/** Delegated subagents and background processes: they keep going after the turn ends. */
function WorkTray({ pane }: { pane: Pane }) {
  const [open, setOpen] = useState(true)
  const [shown, setShown] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const running = pane.subagents.filter(a => a.status === 'running').length + pane.processes.filter(r => r.status === 'running').length
  const finished = pane.subagents.length + pane.processes.length - running
  useEffect(() => {
    if (!running) return
    const tick = setInterval(() => setNow(Date.now()), 1000)
    // A process may end without telling us (no notify): ask now and then while anything runs.
    const poll = setInterval(() => actions.refreshWork(pane.key), 15000)
    return () => { clearInterval(tick); clearInterval(poll) }
  }, [running, pane.key])
  const summary = [
    pane.subagents.length ? tn('pane.work.subagents', pane.subagents.length) : '',
    pane.processes.length ? tn('pane.work.processes', pane.processes.length) : ''
  ].filter(Boolean).join(' · ')
  return (
    <div className="queue-tray work-tray">
      <div className="queue-head-row">
        <button type="button" className="queue-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
          {running ? <span className="work-dot is-running" /> : <Check size={14} strokeWidth={1.5} />}
          <span className="queue-title">{running ? tn('pane.work.runningCount', running) : t('pane.work.allDone')}</span>
          <span className="queue-hint">{summary}</span>
        </button>
        {finished > 0 && <button type="button" className="work-clear" onClick={() => actions.clearFinishedWork(pane.key)}>{t('pane.work.clear')}</button>}
      </div>
      {open && (
        <ul className="queue-list work-list">
          {pane.subagents.map((a: Subagent) => (
            <li key={a.id} className={`work-item is-${a.status}`}>
              <div className="work-row">
                <WorkState status={a.status} />
                <Bot size={13} strokeWidth={1.5} className="work-kind" />
                <span className="work-main" title={a.goal}>{a.goal || a.id}</span>
                <span className="work-meta">{elapsed(a.startedAt, a.endedAt ?? now)}</span>
                {a.status === 'running' && <button type="button" className="queue-x" aria-label={t('pane.work.stop')} title={t('pane.work.stop')} onClick={() => actions.stopSubagent(pane.key, a.id)}><Square size={9} fill="currentColor" strokeWidth={0} /></button>}
              </div>
              <div className="work-sub">
                {a.status === 'running'
                  ? (a.tool ? <>{t('pane.work.using', { tool: a.tool })}{a.toolPreview ? <span className="work-preview"> · {a.toolPreview}</span> : null}</> : t('pane.work.thinking'))
                  : (a.summary ? <span className="work-preview" title={a.summary}>{a.summary}</span> : null)}
                {a.tools > 0 && <span className="work-count">{tn('pane.work.tools', a.tools)}</span>}
              </div>
            </li>
          ))}
          {pane.processes.map((r: BgProcess) => (
            <li key={r.id} className={`work-item is-${r.status}`}>
              <div className="work-row">
                <WorkState status={r.status} />
                <SquareTerminal size={13} strokeWidth={1.5} className="work-kind" />
                <button type="button" className="work-main work-cmd" title={r.command} aria-expanded={shown === r.id} onClick={() => setShown(shown === r.id ? null : r.id)}>{r.command}</button>
                <span className="work-meta">{r.status === 'running' ? elapsed(r.startedAt, now) : r.exitCode != null ? t('pane.work.exit', { code: r.exitCode }) : elapsed(r.startedAt, r.endedAt ?? now)}</span>
                {r.status === 'running' && <button type="button" className="queue-x" aria-label={t('pane.work.kill')} title={t('pane.work.kill')} onClick={() => actions.killProcess(pane.key, r.id)}><Square size={9} fill="currentColor" strokeWidth={0} /></button>}
              </div>
              {shown === r.id && <pre className="work-tail">{r.tail.trim() || t('pane.work.noOutput')}</pre>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function QueueTray({ pane, name }: { pane: Pane; name: string }) {
  const [open, setOpen] = useState(true)
  const n = pane.queued.length
  return (
    <div className="queue-tray">
      <button type="button" className="queue-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
        <Clock3 size={14} strokeWidth={1.5} />
        <span className="queue-title">{tn('pane.queued', n)}</span>
        <span className="queue-hint">{t('pane.queuedHint', { name })}</span>
      </button>
      {open && (
        <ol className="queue-list">
          {pane.queued.map(q => (
            <li key={q.id} className="queue-item">
              <span className="queue-text" title={q.text}>{q.text || t('pane.queuedFiles')}</span>
              {!!q.attachments?.length && <span className="queue-atts"><Paperclip size={12} strokeWidth={1.5} />{q.attachments.length}</span>}
              <button type="button" className="queue-x" aria-label={t('pane.queuedCancel')} title={t('pane.queuedCancel')} disabled={q.sending}
                onClick={() => actions.cancelQueued(pane.key, q.id)}><X size={12} strokeWidth={1.5} /></button>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
