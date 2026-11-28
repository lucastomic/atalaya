import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'
import { actions, useStore, type Pane } from '../lib/store'
import { modelLabel } from '../lib/models'

/** Selector de modelo de la sesión, en la caja de escritura. Cambia solo esta sesión. */
export function ModelPicker({ pane }: { pane: Pane }) {
  const providers = useStore(s => s.modelOptions[pane.profile])
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    void actions.loadModelOptions(pane.profile)
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, pane.profile])

  const flat = useMemo(() => {
    const t = q.trim().toLowerCase()
    return (providers ?? []).flatMap(p => p.models
      .filter(m => !t || m.toLowerCase().includes(t) || modelLabel(m).toLowerCase().includes(t) || p.name.toLowerCase().includes(t))
      .map(m => ({ provider: p, model: m })))
  }, [providers, q])

  const pick = (i: number) => {
    const it = flat[i]
    if (!it) return
    setOpen(false); setQ('')
    void actions.setModel(pane.key, it.model, it.provider.slug)
  }

  const disabled = !pane.sessionId || pane.status === 'loading' || pane.status === 'working'
  let lastProvider = ''

  return (
    <div className="model-picker" ref={root}>
      <button type="button" className="model-btn" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        title={disabled && pane.status === 'working' ? 'Espera a que termine para cambiar de modelo' : 'Cambiar el modelo de esta sesión'}
        onClick={() => { setOpen(!open); setSel(0) }}>
        <span>{modelLabel(pane.model) || 'Modelo'}</span>
        <ChevronDown size={12} strokeWidth={1.5} />
      </button>
      {open && (
        <div className="model-menu" role="dialog" aria-label="Elegir modelo">
          <label className="model-search">
            <Search size={14} strokeWidth={1.5} />
            <input autoFocus value={q} placeholder="Buscar modelo" aria-label="Buscar modelo"
              onChange={e => { setQ(e.target.value); setSel(0) }}
              onKeyDown={e => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, flat.length - 1)) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(sel - 1, 0)) }
                else if (e.key === 'Enter') { e.preventDefault(); pick(sel) }
                else if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
              }} />
          </label>
          <div className="model-list" role="listbox">
            {!providers && <div className="model-empty">Cargando modelos…</div>}
            {providers && flat.length === 0 && <div className="model-empty">Ningún modelo coincide.</div>}
            {flat.map((it, i) => {
              const header = it.provider.slug !== lastProvider ? (lastProvider = it.provider.slug, <div key={`h-${it.provider.slug}`} className="model-group at-label">{it.provider.name}</div>) : null
              const current = it.model === pane.model && (!pane.provider || it.provider.slug === pane.provider)
              return [header,
                <button key={`${it.provider.slug}/${it.model}`} type="button" role="option" aria-selected={current}
                  className={`model-item${i === sel ? ' is-sel' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => pick(i)}>
                  <span className="model-name">{modelLabel(it.model)}</span>
                  <span className="model-id">{it.model}</span>
                  {current && <Check size={14} strokeWidth={1.5} />}
                </button>]
            })}
          </div>
          <div className="model-foot">Solo cambia esta sesión. El modelo por defecto del agente no se toca.</div>
        </div>
      )}
    </div>
  )
}
