/** Archivos que generan los agentes: detección en el texto, tipo y URL a través del puente. */
export type FileKind = 'pdf' | 'image' | 'html' | 'markdown' | 'csv' | 'code' | 'text' | 'video' | 'audio' | 'office' | 'other'

const EXT: Record<string, FileKind> = {
  pdf: 'pdf',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', bmp: 'image',
  html: 'html', htm: 'html',
  md: 'markdown', markdown: 'markdown',
  csv: 'csv', tsv: 'csv',
  json: 'code', js: 'code', mjs: 'code', ts: 'code', tsx: 'code', jsx: 'code', py: 'code', go: 'code', rs: 'code', sh: 'code',
  sql: 'code', yaml: 'code', yml: 'code', toml: 'code', css: 'code', xml: 'code', java: 'code', rb: 'code', php: 'code', ex: 'code',
  txt: 'text', log: 'text', ics: 'text', env: 'text',
  mp4: 'video', webm: 'video', mov: 'video', m4v: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', opus: 'audio',
  docx: 'office', doc: 'office', xlsx: 'office', xls: 'office', pptx: 'office', ppt: 'office', odt: 'office', ods: 'office'
}

export const KIND_LABEL: Record<FileKind, string> = {
  pdf: 'PDF', image: 'Imagen', html: 'Página HTML', markdown: 'Documento', csv: 'Tabla', code: 'Código', text: 'Texto',
  video: 'Vídeo', audio: 'Audio', office: 'Documento de Office', other: 'Archivo'
}

export const fileName = (path: string) => path.split('/').filter(Boolean).pop() ?? path
export const fileExt = (path: string) => (fileName(path).split('.').pop() ?? '').toLowerCase()
export const fileKind = (path: string): FileKind => EXT[fileExt(path)] ?? 'other'

export function fileUrl(path: string, profile?: string, download = false) {
  const q = new URLSearchParams({ path })
  if (profile) q.set('profile', profile)
  if (download) q.set('download', '1')
  return `/api/hermes/file?${q}`
}

/** Ruta absoluta (o ~/) con extensión conocida: lo que los agentes ponen entre `comillas`. */
export function looksLikeFile(s: string) {
  const t = s.trim()
  return /^(~\/|\/)[^\n]*\.[a-z0-9]{1,8}$/i.test(t) && !/\s{2,}/.test(t) && fileKind(t) !== 'other'
}

/**
 * Hermes marca los archivos para entregar con líneas `MEDIA:/ruta` (es lo que envía por Telegram).
 * Las quitamos del texto y las devolvemos como adjuntos.
 */
export function extractMedia(text: string): { text: string; files: string[] } {
  const files: string[] = []
  const out = text.replace(/^[ \t]*MEDIA:[ \t]*(\S[^\n]*?)[ \t]*$/gm, (_m, p: string) => {
    const path = p.replace(/^[`'"<]+|[`'">]+$/g, '')
    if (!files.includes(path)) files.push(path)
    return ''
  })
  return { text: files.length ? out.replace(/\n{3,}/g, '\n\n').trim() : text, files }
}

/** Parser CSV pequeño con comillas. */
export function parseCsv(text: string, sep?: string): string[][] {
  const delim = sep ?? (text.split('\n', 1)[0].includes('\t') ? '\t' : text.split('\n', 1)[0].split(';').length > text.split('\n', 1)[0].split(',').length ? ';' : ',')
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}

/**
 * Mensaje del usuario tal como lo guarda Hermes: el texto con referencias `@file:ruta` en línea y,
 * al final, `--- Context Warnings ---` / `--- Attached Context ---` con el contenido expandido de los
 * archivos (agent/context_references.py). Para mostrarlo: quitamos ese pie y sacamos las referencias
 * como adjuntos. Las rutas relativas lo son al home del gateway.
 */
export function parseUserMessage(raw: string): { text: string; files: { name: string; path?: string; kind: 'image' | 'file' }[] } {
  let text = raw.replace(/\n*--- (?:Context Warnings|Attached Context) ---\n[\s\S]*$/, '')
  const files: { name: string; path?: string; kind: 'image' | 'file' }[] = []
  const add = (p: string, kind: 'image' | 'file') => {
    const clean = p.replace(/^[`"']|[`"']$/g, '')
    // Sin carpeta (p. ej. "[User attached image: x.png]") no sabemos dónde está: ficha sin enlace.
    const path = !clean.includes('/') ? undefined : clean.startsWith('/') || clean.startsWith('~') ? clean : `~/${clean}`
    if (!files.some(f => f.name === fileName(clean) && f.path === path)) files.push({ name: fileName(clean), path, kind })
  }
  text = text.replace(/@(?:file|folder):(`[^`]+`|"[^"]+"|\S+)/g, (_m, p: string) => { add(p, fileKind(p) === 'image' ? 'image' : 'file'); return '' })
  text = text.replace(/\[User attached image: ([^\]]+)\]/g, (_m, p: string) => { add(p.trim(), 'image'); return '' })
  return { text: text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), files }
}
