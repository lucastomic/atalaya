import { useEffect, useRef, useState } from 'react'
import { actions, useStore, type FileRef } from '../lib/store'
import { fileKind, fileName, fileUrl, KIND_LABEL, parseCsv } from '../lib/files'
import { displayName, orbOf } from '../lib/agents'
import { Markdown } from './Markdown'
import { FileIcon } from './Attachments'
import { X } from 'lucide-react'
import { Button, Orb, StatusDot } from '../ui/ds'
import { locale, t } from '../lib/i18n'

const TEXT_MAX = 5 * 1024 * 1024

/** File viewer on the right (like Claude's artifacts): splits the screen, with tabs. */
export function Viewer() {
  const tabs = useStore(s => s.viewer.tabs)
  const activeKey = useStore(s => s.viewer.active)
  const width = useStore(s => s.viewer.width)
  const profiles = useStore(s => s.profiles)
  const active = tabs.find(tab => tab.key === activeKey) ?? tabs[tabs.length - 1]
  const dragging = useRef(false)

  useEffect(() => {
    const move = (e: MouseEvent) => { if (dragging.current) actions.setViewerWidth(window.innerWidth - e.clientX) }
    const up = () => { dragging.current = false; document.body.style.cursor = ''; document.body.style.userSelect = '' }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
  }, [])

  if (!active) return null
  const kind = fileKind(active.path)

  return (
    <aside className="viewer" style={{ width }} aria-label={t('viewer.label')}>
      <div className="viewer-resize" role="separator" aria-orientation="vertical" aria-label={t('viewer.resize')}
        onMouseDown={() => { dragging.current = true; document.body.style.cursor = 'col-resize'; document.body.style.userSelect = 'none' }} />
      <div className="viewer-tabs" role="tablist">
        {tabs.map(tab => (
          <div key={tab.key} className={`viewer-tab${tab.key === active.key ? ' on' : ''}`} role="tab" aria-selected={tab.key === active.key}>
            <button className="viewer-tab-name" onClick={() => actions.focusFile(tab.key)} title={tab.path}>
              <FileIcon kind={fileKind(tab.path)} size={8} />
              <span className="trunc">{fileName(tab.path)}</span>
            </button>
            <button className="at-icon-btn is-small" aria-label={t('viewer.closeTab', { name: fileName(tab.path) })} onClick={() => actions.closeFile(tab.key)}><X size={12} strokeWidth={1.5} /></button>
          </div>
        ))}
        <span style={{ flex: 1 }} />
        <button className="at-icon-btn" aria-label={t('viewer.close')} title={t('viewer.close')} onClick={() => actions.closeViewer()}><X size={16} strokeWidth={1.5} /></button>
      </div>
      <div className="viewer-bar">
        <span className="trunc" style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          {active.profile && <><Orb orb={orbOf(active.profile)} size="sm" /><span>{displayName(active.profile, profiles.find(p => p.name === active.profile)?.display_name)}</span><span className="faint">·</span></>}
          <span className="faint trunc" title={active.path}>{KIND_LABEL[kind]} · {active.path}</span>
        </span>
        <CopyPath path={active.path} />
        <a className="at-btn at-btn-quiet at-btn-sm" href={fileUrl(active.path, active.profile)} target="_blank" rel="noreferrer">{t('viewer.openSeparately')}</a>
        <a className="at-btn at-btn-quiet at-btn-sm" href={fileUrl(active.path, active.profile, true)} download={fileName(active.path)}>{t('viewer.download')}</a>
      </div>
      <div className="viewer-body" key={active.key}>
        <FileView file={active} />
      </div>
    </aside>
  )
}

function CopyPath({ path }: { path: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard?.writeText(path); setDone(true); setTimeout(() => setDone(false), 1200) }}>
      {done ? t('viewer.copied') : t('viewer.copyPath')}
    </Button>
  )
}

function useText(url: string, enabled: boolean) {
  const [state, setState] = useState<{ text?: string; error?: string; loading: boolean }>({ loading: enabled })
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    setState({ loading: true })
    fetch(url).then(async res => {
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`)
      const len = Number(res.headers.get('content-length') ?? 0)
      if (len > TEXT_MAX) throw new Error(t('viewer.tooBig', { mb: Math.round(len / 1048576) }))
      return res.text()
    }).then(text => { if (!cancelled) setState({ text, loading: false }) })
      .catch(e => { if (!cancelled) setState({ error: e instanceof Error ? e.message : String(e), loading: false }) })
    return () => { cancelled = true }
  }, [url, enabled])
  return state
}

function FileView({ file }: { file: FileRef }) {
  const kind = fileKind(file.path)
  const url = fileUrl(file.path, file.profile)
  const [mode, setMode] = useState<'view' | 'source'>('view')
  const needsText = kind === 'markdown' || kind === 'csv' || kind === 'code' || kind === 'text' || (kind === 'html' && mode === 'source')
  const { text, error, loading } = useText(url, needsText)
  const [zoom, setZoom] = useState(false)

  const toggle = (kind === 'html' || kind === 'markdown') && (
    <div className="seg-toggle viewer-mode" role="group" aria-label={t('viewer.mode')}>
      <button className={mode === 'view' ? 'is-on' : ''} aria-pressed={mode === 'view'} onClick={() => setMode('view')}>{t('viewer.view')}</button>
      <button className={mode === 'source' ? 'is-on' : ''} aria-pressed={mode === 'source'} onClick={() => setMode('source')}>{t('viewer.code')}</button>
    </div>
  )

  if (needsText && loading) return <div className="viewer-msg"><StatusDot status="working" label={t('viewer.loading')} /></div>
  if (needsText && error) return <div className="viewer-msg error">{error}</div>

  switch (kind) {
    case 'pdf':
      return <iframe className="viewer-frame" src={url} title={fileName(file.path)} />
    case 'image':
      return (
        <div className={`viewer-image${zoom ? ' zoom' : ''}`} onClick={() => setZoom(!zoom)} title={zoom ? t('viewer.fit') : t('viewer.actualSize')}>
          <img src={url} alt={fileName(file.path)} />
        </div>
      )
    case 'video':
      return <div className="viewer-media"><video src={url} controls /></div>
    case 'audio':
      return <div className="viewer-media"><audio src={url} controls /></div>
    case 'html':
      return (
        <>
          {toggle}
          {mode === 'view'
            ? <iframe className="viewer-frame white" src={url} title={fileName(file.path)} sandbox="allow-scripts allow-popups allow-forms" />
            : <Code text={text ?? ''} />}
        </>
      )
    case 'markdown':
      return <>{toggle}{mode === 'view' ? <div className="viewer-doc"><Markdown text={text ?? ''} profile={file.profile} /></div> : <Code text={text ?? ''} />}</>
    case 'csv':
      return <CsvTable text={text ?? ''} />
    case 'code':
    case 'text': {
      let shown = text ?? ''
      if (file.path.toLowerCase().endsWith('.json')) { try { shown = JSON.stringify(JSON.parse(shown), null, 2) } catch { /* leave as is */ } }
      return <Code text={shown} />
    }
    default:
      return (
        <div className="viewer-msg" style={{ flexDirection: 'column', gap: 12 }}>
          <FileIcon kind={kind} size={28} />
          <div>{kind === 'office' ? t('viewer.officeNoPreview') : t('viewer.noPreview')}</div>
          <a className="at-btn at-btn-primary at-btn-md" href={fileUrl(file.path, file.profile, true)} download={fileName(file.path)}>{t('viewer.download')}</a>
        </div>
      )
  }
}

function Code({ text }: { text: string }) {
  const lines = text.split('\n')
  const shown = lines.length > 5000 ? lines.slice(0, 5000) : lines
  return (
    <div className="viewer-code">
      <pre><code>{shown.map((l, i) => <div key={i} className="code-line"><span className="ln">{i + 1}</span><span>{l || ' '}</span></div>)}</code></pre>
      {lines.length > 5000 && <div className="viewer-msg">{t('viewer.linesTruncated', { n: lines.length.toLocaleString(locale()) })}</div>}
    </div>
  )
}

function CsvTable({ text }: { text: string }) {
  const rows = parseCsv(text)
  const [head, ...body] = rows
  const shown = body.slice(0, 2000)
  if (!head) return <div className="viewer-msg">{t('viewer.emptyTable')}</div>
  return (
    <div className="viewer-table">
      <table>
        <thead><tr><th className="ln">#</th>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>{shown.map((r, i) => <tr key={i}><td className="ln">{i + 1}</td>{head.map((_, j) => <td key={j}>{r[j] ?? ''}</td>)}</tr>)}</tbody>
      </table>
      {body.length > shown.length && <div className="viewer-msg">{t('viewer.rowsTruncated', { n: body.length.toLocaleString(locale()) })}</div>}
    </div>
  )
}
