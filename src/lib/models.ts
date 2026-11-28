/** Nombre legible de un modelo: "claude-opus-5-5" → "Opus 5.5", "gpt-6.2-sol" → "GPT-6.2 Sol". */
export function modelLabel(id?: string) {
  if (!id) return ''
  const c = id.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:[-.](\d{1,2}))?(?:-\d{8})?$/i)
  if (c) return `${c[1][0].toUpperCase()}${c[1].slice(1)} ${c[2]}${c[3] ? '.' + c[3] : ''}`
  const g = id.match(/^gpt-([\d.]+)(?:-(.+))?$/i)
  if (g) return `GPT-${g[1]}${g[2] ? ' ' + g[2].split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ') : ''}`
  return id.replace(/^[a-z-]+\//, '')
}
