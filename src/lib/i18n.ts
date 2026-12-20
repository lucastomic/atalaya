/**
 * Minimal i18n. The UI language follows the system (`navigator.language`) and can be forced with
 * `"language": "en" | "es"` in ~/.config/atalaya/config.json. Strings live in src/i18n/<area>.ts,
 * each exporting `{ en: {...}, es: {...} }` with keys prefixed by the area (e.g. `pane.interrupt`).
 * Interpolation: `t('pane.writeTo', { name })` with `{name}` placeholders in the strings.
 */
import app from '../i18n/app'
import sidebar from '../i18n/sidebar'
import launcher from '../i18n/launcher'
import inbox from '../i18n/inbox'
import pane from '../i18n/pane'
import model from '../i18n/model'
import viewer from '../i18n/viewer'
import ds from '../i18n/ds'
import store from '../i18n/store'
import lib from '../i18n/lib'
import team from '../i18n/team'

export type Lang = 'en' | 'es'
type Dict = Record<string, string>
const parts: { en: Dict; es: Dict }[] = [app, sidebar, launcher, inbox, pane, model, viewer, ds, store, lib, team]
const dict: Record<Lang, Dict> = { en: {}, es: {} }
for (const p of parts) { Object.assign(dict.en, p.en); Object.assign(dict.es, p.es) }

const detect = (): Lang => (typeof navigator !== 'undefined' && /^es\b/i.test(navigator.language) ? 'es' : 'en')
let lang: Lang = detect()

export const getLang = () => lang
export function setLang(l: string | null | undefined) { if (l === 'en' || l === 'es') lang = l }
/** BCP 47 locale for dates and numbers. */
export const locale = () => (lang === 'es' ? 'es-ES' : 'en-US')

export function t(key: string, vars?: Record<string, string | number>): string {
  let s = dict[lang][key] ?? dict.en[key] ?? key
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  return s
}

/** Plural: uses `<key>.one` when n === 1 and `<key>.other` otherwise; `{n}` is available. */
export const tn = (key: string, n: number, vars?: Record<string, string | number>) => t(`${key}.${n === 1 ? 'one' : 'other'}`, { n, ...vars })

/** The string in every language (to recognise values saved while another language was active). */
export const tAll = (key: string): string[] => [dict.en[key], dict.es[key]].filter((v): v is string => typeof v === 'string')
