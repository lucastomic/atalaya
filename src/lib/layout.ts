// Tiles n panes into rows that always fill the area: no empty cells.
// Rows differ by at most one pane; the fuller rows go first, so with 3 panes on a narrow screen
// the third one takes the whole bottom row. Width decides how many fit side by side.

export const MIN_PANE_WIDTH = 460

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
const lcm = (a: number, b: number) => (a / gcd(a, b)) * b

export type Tiling = { columns: number; rows: number; spans: number[] }

export function tile(n: number, width: number): Tiling {
  if (n <= 0) return { columns: 1, rows: 1, spans: [] }
  const fit = Math.max(1, Math.floor(width / MIN_PANE_WIDTH))
  // Prefer a square-ish arrangement (2×2 rather than 4×1 on a wide screen) unless it does not fit.
  const square = Math.ceil(Math.sqrt(n))
  const perRow = Math.min(fit, n <= 3 ? n : square)
  const rows = Math.ceil(n / perRow)
  const base = Math.floor(n / rows)
  const extra = n % rows // the first `extra` rows get one more pane
  const sizes = Array.from({ length: rows }, (_, r) => base + (r < extra ? 1 : 0))
  const columns = sizes.reduce(lcm, 1)
  const spans = sizes.flatMap(k => Array<number>(k).fill(columns / k))
  return { columns, rows, spans }
}
