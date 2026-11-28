import type { OrbIndex } from '../ui/ds'

/** Design system orbs (orb-1 … orb-12), assigned by order in the Hermes profile list. */
let order: string[] = []

export function setProfileOrder(names: string[]) {
  order = names
}

export function orbOf(name: string): OrbIndex {
  let i = order.indexOf(name)
  if (i < 0) { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; i = h }
  return (1 + (i % 12)) as OrbIndex
}

export function displayName(name: string, display?: string) {
  if (display) return display
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Hermes descriptions are usually "Name — role: detail…". We keep the short role. */
export function shortRole(description?: string) {
  if (!description) return ''
  const s = description.replace(/^['"]|['"]$/g, '')
  const afterDash = s.includes('—') ? s.split('—').slice(1).join('—') : s
  return afterDash.trim().split(/[.;]/)[0].slice(0, 80)
}
