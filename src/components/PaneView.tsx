import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, FileText, Paperclip, Square, X } from 'lucide-react'
import { actions, MAX_ATTACHMENT, useStore, type Ask, type Item, type Pane, type ToolCall as Tool } from '../lib/store'
import { displayName, orbOf, shortRole } from '../lib/agents'
import { convStatus } from '../lib/status'
import { extractMedia, fileUrl } from '../lib/files'
import { Markdown } from './Markdown'
import { Attachments } from './Attachments'
import { Button, Orb, PanelHeader, StatusDot, ToolCall } from '../ui/ds'
import { ModelPicker } from './ModelPicker'
import { modelLabel } from '../lib/models'

const PAGE = 120

export function PaneView({ paneKey, index }: { paneKey: string; index: number }) {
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
    <section className={`pane${focused ? ' is-active' : ''}${dragging ? ' is-drop' : ''}`} aria-label={`${name} — ${pane.title}`} onMouseDown={() => actions.focus(pane.key)}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
      onDrop={e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); e.stopPropagation(); setDragging(false); addFiles(Array.from(e.dataTransfer.files)); actions.focus(pane.key) }}>
      {dragging && <div className="drop-hint">Suelta para adjuntar a {name}</div>}
      <PanelHeader agent={name} orb={orb} title={pane.title} status={status} index={index + 1} active={focused}
        onInterrupt={() => actions.interrupt(pane.key)} onClose={() => actions.close(pane.key)} />

      <div className="transcript" ref={scroller} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        {pane.items.length === 0 && pane.status !== 'loading' && !pane.error && (
          <div className="pane-empty">
            <Orb orb={orb} size="lg" />
            <div className="heading">{name}</div>
            <div className="pane-empty-role">{shortRole(profile?.description) || 'Lista para trabajar'}</div>
          </div>
        )}
        {pane.status === 'loading' && pane.items.length === 0 && <div className="pane-note"><StatusDot status="working" label="Abriendo la conversación…" /></div>}
        {pane.error && <div className="notice is-error">{pane.error}</div>}
        {hidden > 0 && <Button size="sm" variant="ghost" className="older" onClick={() => setShowAll(true)}>Ver {hidden} mensajes anteriores</Button>}
        {items.map(item => <ItemView key={item.id} item={item} profile={pane.profile} />)}
        {pane.status === 'working' && !streaming && (
          <div className="pane-note"><StatusDot status="working" label={pane.thinking && pane.thinking !== '…' ? pane.thinking : 'Pensando…'} /></div>
        )}
        {pane.asks.map(a => <AskView key={String(a.rpcId)} ask={a} paneKey={pane.key} agent={name} />)}
        {pane.modelConfirm && (
          <div className="model-confirm">
            <p className="ask-text">¿Cambiar a <b>{modelLabel(pane.modelConfirm.model)}</b> en esta sesión?</p>
            <p className="model-confirm-note">{pane.modelConfirm.message}</p>
            <div className="ask-actions">
              <Button size="sm" variant="primary" onClick={() => actions.setModel(pane.key, pane.modelConfirm!.model, pane.modelConfirm!.provider, true)}>Cambiar modelo</Button>
              <Button size="sm" variant="ghost" onClick={() => actions.cancelModelChange(pane.key)}>Cancelar</Button>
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
            return <button key={i} type="button" className="att-chip sent" onClick={open} disabled={!open} title={a.path ? `${a.name} · abrir en el visor` : a.name}>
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

/** Las herramientas van plegadas en una línea: nombre en mono, resumen en una frase. */
function Tools({ tools }: { tools: Tool[] }) {
  const running = tools.filter(t => !t.done)
  const secs = tools.reduce((s, t) => s + (t.duration ?? 0), 0)
  const last = running[running.length - 1] ?? tools[tools.length - 1]
  const names = [...new Set(tools.map(t => t.name))]
  const summary = running.length
    ? (last.preview || 'en curso…')
    : `${tools.length === 1 ? (tools[0].summary || 'hecho') : `${tools.length} herramientas · ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`}${secs >= 1 ? ` · ${Math.round(secs)} s` : ''}`
  const output = tools.map(t => `${t.done ? '✓' : '…'} ${t.name}${t.duration ? ` (${t.duration.toFixed(1)} s)` : ''}${t.summary || t.preview ? `\n  ${(t.summary || t.preview || '').replace(/\n/g, '\n  ')}` : ''}`).join('\n')
  return <ToolCall name={last.name} summary={summary} output={output} running={running.length > 0} />
}

const CHOICE: Record<string, string> = { once: 'Aprobar', session: 'Aprobar en esta sesión', always: 'Aprobar siempre', deny: 'Rechazar' }

function AskView({ ask, paneKey, agent }: { ask: Ask; paneKey: string; agent: string }) {
  const [value, setValue] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const p = ask.params ?? {}

  if (ask.method === 'approval') {
    const choices: string[] = p.choices ?? ['once', ...(p.allow_session !== false ? ['session'] : []), ...(p.allow_permanent ? ['always'] : []), 'deny']
    return (
      <div className="ask">
        <div className="ask-head"><StatusDot status="needs" /><span className="ask-kind at-label">Aprobación{p.tool_name ? ` · ${p.tool_name}` : ''}</span></div>
        <p className="ask-text">{p.description || `${agent} quiere ejecutar un comando en la VPS.`}</p>
        {p.command && <pre className="at-code">{p.command}</pre>}
        <div className="ask-actions">
          {choices.map(c => (
            <Button key={c} size="sm" variant={c === 'once' ? 'primary' : c === 'deny' ? 'ghost' : 'quiet'} onClick={() => actions.answer(ask, { choice: c }, paneKey)}>{CHOICE[c] ?? c}</Button>
          ))}
        </div>
      </div>
    )
  }

  if (ask.method === 'clarify') {
    const qs: { qid: string; question: string; choices?: string[] }[] = p.questions ?? []
    return (
      <div className="ask">
        <div className="ask-head"><StatusDot status="needs" /><span className="ask-kind at-label">Pregunta</span></div>
        <p className="ask-text">{agent} tiene {qs.length > 1 ? `${qs.length} preguntas` : 'una pregunta'}.</p>
        {qs.map(q => (
          <div key={q.qid} className="ask-q">
            <div>{q.question}</div>
            {q.choices?.length ? (
              <div className="ask-actions">{q.choices.map(c => (
                <Button key={c} size="sm" variant={answers[q.qid] === c ? 'primary' : 'quiet'} onClick={() => setAnswers(a => ({ ...a, [q.qid]: c }))}>{c}</Button>
              ))}</div>
            ) : (
              <input className="field" type="text" value={answers[q.qid] ?? ''} onChange={e => setAnswers(a => ({ ...a, [q.qid]: e.target.value }))} placeholder="Tu respuesta" aria-label={q.question} />
            )}
          </div>
        ))}
        <div className="ask-actions">
          <Button size="sm" variant="primary" onClick={() => actions.answer(ask, { answers, outcome: 'submitted' }, paneKey)}>Responder</Button>
          <Button size="sm" variant="ghost" onClick={() => actions.answer(ask, { outcome: 'cancelled' }, paneKey)}>Saltar</Button>
        </div>
      </div>
    )
  }

  const isSecret = ask.method === 'secret'
  return (
    <form className="ask" onSubmit={e => { e.preventDefault(); actions.answer(ask, { value }, paneKey) }}>
      <div className="ask-head"><StatusDot status="needs" /><span className="ask-kind at-label">{isSecret ? 'Secreto' : 'Contraseña'}</span></div>
      <p className="ask-text">{isSecret ? `${agent} necesita ${p.env_var ?? 'un secreto'}.` : `${agent} pide la contraseña de sudo.`}</p>
      {(p.prompt || p.command) && <pre className="at-code">{p.prompt ?? p.command}</pre>}
      <input className="field" type="password" value={value} onChange={e => setValue(e.target.value)} autoFocus aria-label={isSecret ? 'Secreto' : 'Contraseña'} />
      <div className="ask-actions">
        <Button size="sm" variant="primary" type="submit">Enviar</Button>
        <Button size="sm" variant="ghost" onClick={() => actions.answer(ask, { value: '' }, paneKey)}>Rechazar</Button>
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
    const t = text.trim()
    const files = pending
    setText(''); setPending([])
    void actions.send(pane.key, t, files)
  }

  return (
    <div className="composer">
      <div className="composer-box" onClick={e => { if (e.target === e.currentTarget) ref.current?.focus() }}>
        {pending.length > 0 && (
          <div className="pending-atts">
            {pending.map((f, i) => (
              <span key={i} className={`att-chip${f.size > MAX_ATTACHMENT ? ' is-error' : ''}`} title={`${f.name} · ${fmtSize(f.size)}`}>
                {previews[i] ? <img src={previews[i]} alt="" /> : <FileText size={14} strokeWidth={1.5} />}
                <span className="att-chip-name">{f.name}</span>
                <span className="att-chip-size">{f.size > MAX_ATTACHMENT ? 'Más de 25 MB' : fmtSize(f.size)}</span>
                <button type="button" aria-label={`Quitar ${f.name}`} onClick={() => setPending(pending.filter((_, j) => j !== i))}><X size={12} strokeWidth={1.5} /></button>
              </span>
            ))}
          </div>
        )}
        <label className="at-sr" htmlFor={`msg-${pane.key}`}>Mensaje para {name}</label>
        <textarea id={`msg-${pane.key}`} ref={ref} rows={1} value={text} disabled={!ready}
          placeholder={ready ? (busy ? `Añade algo mientras ${name} trabaja…` : `Escribe a ${name}…`) : 'Conectando…'}
          onChange={e => setText(e.target.value)}
          onPaste={e => { const files = Array.from(e.clipboardData.files); if (files.length) { e.preventDefault(); addFiles(files) } }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
        <span className="composer-bar">
          <input ref={fileInput} type="file" multiple hidden onChange={e => { addFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <button type="button" className="composer-attach" aria-label="Adjuntar archivos" title="Adjuntar archivos (también puedes arrastrarlos o pegarlos)" disabled={!ready} onClick={() => fileInput.current?.click()}>
            <Paperclip size={16} strokeWidth={1.5} />
          </button>
          <ModelPicker pane={pane} />
          <span style={{ flex: 1 }} />
          {busy && <button type="button" className="composer-stop" aria-label="Interrumpir" title="Interrumpir (⌘.)" onClick={() => actions.interrupt(pane.key)}><Square size={10} fill="currentColor" strokeWidth={0} /></button>}
          <button type="button" className="composer-send" aria-label="Enviar" disabled={!canSend} onClick={submit}><ArrowUp size={16} strokeWidth={2} /></button>
        </span>
      </div>
    </div>
  )
}
