/**
 * Atalaya design system components (docs/design-system), ported to React with the same
 * classes as src/design/components.css and the handlers the app needs.
 */
import { useState, type ReactNode } from 'react'
import { t } from '../lib/i18n'

export type OrbIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12
/** The four system states, plus `error` (danger, always shown with a word). */
export type Status = 'working' | 'needs' | 'new' | 'ready' | 'error'

/** Getters so labels are translated at read time. */
export const STATUS_LABEL: Record<Status, string> = {
  get working() { return t('ds.status.working') },
  get needs() { return t('ds.status.needs') },
  get new() { return t('ds.status.new') },
  get ready() { return t('ds.status.ready') },
  get error() { return t('ds.status.error') }
}

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Orb({ orb, size = 'md', status, label }: { orb: OrbIndex; size?: 'xs' | 'sm' | 'md' | 'lg'; status?: Status | null; label?: string }) {
  return (
    <span className={cx('at-orb', `at-orb-${size}`)} style={{ '--orb': `var(--orb-${orb})` } as React.CSSProperties} aria-hidden={label ? undefined : true} title={label}>
      {status === 'needs' && <span className="at-orb-fire" />}
    </span>
  )
}

export function StatusDot({ status, label, hideLabel }: { status: Status; label?: string; hideLabel?: boolean }) {
  return (
    <span className={cx('at-status', `at-status-${status}`)}>
      <span className="at-dot" />
      {hideLabel ? <span className="at-sr">{STATUS_LABEL[status]}</span> : <span className="at-status-label">{label ?? STATUS_LABEL[status]}</span>}
    </span>
  )
}

export function Kbd({ keys }: { keys: string[] }) {
  return <span className="at-kbd-group">{keys.map((k, i) => <kbd key={i} className="at-kbd">{k}</kbd>)}</span>
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' | 'ghost'; size?: 'sm' | 'md'; shortcut?: string[] }
export function Button({ variant = 'quiet', size = 'md', shortcut, className, children, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} className={cx('at-btn', `at-btn-${variant}`, `at-btn-${size}`, className)}>
      {children}{shortcut && <Kbd keys={shortcut} />}
    </button>
  )
}

export function AgentChip({ name, orb, status, active, count, title, onClick }: { name: string; orb: OrbIndex; status?: Status; active?: boolean; count?: number; title?: string; onClick?: () => void }) {
  return (
    <button type="button" className={cx('at-chip', active && 'is-active')} onClick={onClick} aria-pressed={!!active} title={title}>
      <Orb orb={orb} size="sm" status={status} />
      <span className="at-chip-name">{name}</span>
      {!!count && <span className="at-chip-count">{count}</span>}
      {status === 'needs' && <span className="at-sr">{STATUS_LABEL.needs}</span>}
    </button>
  )
}

export function ConversationRow({ agent, orb, title, snippet, time, status, selected, open, openLabel, onClick }: {
  agent: string; orb: OrbIndex; title: string; snippet: string; time: string; status: Status; selected?: boolean; open?: boolean; openLabel?: string; onClick?: () => void
}) {
  return (
    <div className={cx('at-row', `at-row-${status}`, selected && 'is-selected')} role="button" tabIndex={0} onClick={onClick}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick?.() } }} title={snippet ? `${title}\n\n${snippet}` : title}>
      <Orb orb={orb} size="md" status={status === 'needs' ? 'needs' : null} />
      <div className="at-row-main">
        <div className="at-row-top">
          <span className="at-row-agent">{agent}</span>
          <span className="at-row-title">{title}</span>
          <span className="at-row-time">{time}</span>
        </div>
        <div className="at-row-bottom">
          <span className="at-row-snippet">{snippet}</span>
          {open && <span className="at-row-open">{openLabel ?? t('ds.open')}</span>}
          <StatusDot status={status} hideLabel={status !== 'needs' && status !== 'working' && status !== 'error'} />
        </div>
      </div>
    </div>
  )
}

export function InboxItem({ kind, agent, orb, text, detail, time, children, onClick }: {
  kind: 'approval' | 'question' | 'done'; agent: string; orb: OrbIndex; text: string; detail?: string; time?: string; children?: ReactNode; onClick?: () => void
}) {
  return (
    <div className={cx('at-inbox', `at-inbox-${kind}`, onClick && 'is-clickable')} onClick={onClick}>
      <div className="at-inbox-head">
        <Orb orb={orb} size="sm" status={kind === 'done' ? null : 'needs'} />
        <span className="at-inbox-agent">{agent}</span>
        <span className="at-label at-inbox-kind">{kind === 'approval' ? t('ds.kind.approval') : kind === 'question' ? t('ds.kind.question') : t('ds.kind.done')}</span>
        {time && <span className="at-row-time">{time}</span>}
      </div>
      <p className="at-inbox-text">{text}</p>
      {detail && <pre className="at-code">{detail}</pre>}
      {children && <div className="at-inbox-actions">{children}</div>}
    </div>
  )
}

export function PanelHeader({ agent, orb, title, status, index, active, unread, onInterrupt, onDetach, onClose }: {
  agent: string; orb: OrbIndex; title: string; status: Status; index?: number; active?: boolean; unread?: boolean; onInterrupt?: () => void; onDetach?: () => void; onClose?: () => void
}) {
  return (
    <div className={cx('at-panel-head', active && 'is-active')}>
      <Orb orb={orb} size="sm" status={status === 'needs' ? 'needs' : null} />
      <span className="at-panel-agent">{agent}</span>
      <span className="at-panel-title" title={title}>{title}</span>
      <StatusDot status={unread && status === 'ready' ? 'new' : status} />
      <span className="at-panel-spacer" />
      {status === 'working' && onInterrupt && <Button size="sm" variant="ghost" shortcut={['⌘', '.']} onClick={e => { e.stopPropagation(); onInterrupt() }}>{t('ds.interrupt')}</Button>}
      {index ? <Kbd keys={['⌘', String(index)]} /> : null}
      {onDetach && (
        <button type="button" className="at-icon-btn" aria-label={t('ds.detachPanel')} title={t('ds.detachPanelHint')} onClick={e => { e.stopPropagation(); onDetach() }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-8 8M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></svg>
        </button>
      )}
      {onClose && (
        <button type="button" className="at-icon-btn" aria-label={t('ds.closePanel')} title={t('ds.closePanelHint')} onClick={e => { e.stopPropagation(); onClose() }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      )}
    </div>
  )
}

export function ToolCall({ name, summary, output, running, defaultOpen }: { name: string; summary: string; output?: string; running?: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen)
  return (
    <div className={cx('at-tool', open && 'is-open')}>
      <button type="button" className="at-tool-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="at-tool-caret">›</span>
        <span className="at-tool-name">{name}</span>
        <span className="at-tool-summary">{summary}</span>
        {running && <StatusDot status="working" hideLabel />}
      </button>
      {open && <pre className="at-code at-tool-body">{output || summary}</pre>}
    </div>
  )
}

export function Greeting({ text, summary }: { text: string; summary?: ReactNode }) {
  return (
    <div className="at-greeting">
      <h1 className="at-greeting-text">{text}</h1>
      {summary && <p className="at-greeting-summary">{summary}</p>}
    </div>
  )
}

/** Inline Atalaya mark (tower + fire) so it follows the theme. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={t('ds.logo')}>
      <path fill="var(--ink)" fillRule="evenodd" d="M13 58 L25.5 18 L38.5 18 L51 58 L42.6 58 L40.1 49 L23.9 49 L21.4 58 Z M26.2 41.5 L37.8 41.5 L34.4 27 L29.6 27 Z" />
      <path fill="var(--ink)" d="M22 13 H42 V18 H22 Z" />
      <circle cx="32" cy="6.5" r="4.5" fill="var(--fuego)" />
    </svg>
  )
}
