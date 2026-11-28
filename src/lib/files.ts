/** Files produced by agents: detection in text, kind and URL through the bridge. */
import { t } from './i18n'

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

/** Getters so labels are translated at read time. */
export const KIND_LABEL: Record<FileKind, string> = {
  get pdf() { return t('lib.kind.pdf') },
  get image() { return t('lib.kind.image') },
  get html() { return t('lib.kind.html') },
  get markdown() { return t('lib.kind.markdown') },
  get csv() { return t('lib.kind.csv') },
  get code() { return t('lib.kind.code') },
  get text() { return t('lib.kind.text') },
  get video() { return t('lib.kind.video') },
  get audio() { return t('lib.kind.audio') },
  get office() { return t('lib.kind.office') },
  get other() { return t('lib.kind.other') }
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

/** Absolute (or ~/) path with a known extension: what agents put between `backticks`. */
export function looksLikeFile(s: string) {
  const t = s.trim()
  return /^(~\/|\/)[^\n]*\.[a-z0-9]{1,8}$/i.test(t) && !/\s{2,}/.test(t) && fileKind(t) !== 'other'
}

/**
 * Hermes marks deliverable files with `MEDIA:/path` lines (what it sends over Telegram).
 * We strip them from the text and return them as attachments.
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

/** Small CSV parser with quote support. */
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
 * User message as Hermes stores it: the text with inline `@file:path` references and, at the end,
 * `--- Context Warnings ---` / `--- Attached Context ---` with the expanded file contents
 * (agent/context_references.py). To display it we drop that footer and pull the references out
 * as attachments. Relative paths are relative to the gateway home.
 */
export function parseUserMessage(raw: string): { text: string; files: { name: string; path?: string; kind: 'image' | 'file' }[] } {
  let text = raw.replace(/\n*--- (?:Context Warnings|Attached Context) ---\n[\s\S]*$/, '')
  const files: { name: string; path?: string; kind: 'image' | 'file' }[] = []
  const add = (p: string, kind: 'image' | 'file') => {
    const clean = p.replace(/^[`"']|[`"']$/g, '')
    // No folder (e.g. "[User attached image: x.png]"): we do not know where it is, so no link.
    const path = !clean.includes('/') ? undefined : clean.startsWith('/') || clean.startsWith('~') ? clean : `~/${clean}`
    if (!files.some(f => f.name === fileName(clean) && f.path === path)) files.push({ name: fileName(clean), path, kind })
  }
  text = text.replace(/@(?:file|folder):(`[^`]+`|"[^"]+"|\S+)/g, (_m, p: string) => { add(p, fileKind(p) === 'image' ? 'image' : 'file'); return '' })
  text = text.replace(/\[User attached image: ([^\]]+)\]/g, (_m, p: string) => { add(p.trim(), 'image'); return '' })
  return { text: text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), files }
}
