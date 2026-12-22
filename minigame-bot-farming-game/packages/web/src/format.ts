const DASH = "—"

function groupThousands(text: string): string {
  const [whole, fraction] = text.split(".")
  const grouped = (whole ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

/** `$1,234.50`; cents are kept so a cash ticker never hides movement. */
export function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return DASH
  const rounded = Math.abs(value) < 0.005 ? 0 : value
  const sign = rounded < 0 ? "-" : ""
  return `${sign}$${groupThousands(Math.abs(rounded).toFixed(2))}`
}

/** Short form for tight cards: `$4`, `$12.30`, `$1.2k`, `$3.4M`. */
export function formatCompactMoney(value: number): string {
  if (!Number.isFinite(value)) return DASH
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs < 1000) return formatMoney(value)
  const trim = (n: number) => n.toFixed(1).replace(/\.0$/, "")
  if (abs < 1e6) return `${sign}$${trim(abs / 1000)}k`
  if (abs < 1e9) return `${sign}$${trim(abs / 1e6)}M`
  return `${sign}$${trim(abs / 1e9)}B`
}

export function formatNumber(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return DASH
  const text = Math.abs(value).toFixed(decimals)
  return `${value < 0 ? "-" : ""}${groupThousands(text)}`
}

export function formatRate(perMinute: number): string {
  if (!Number.isFinite(perMinute)) return DASH
  return `${formatMoney(perMinute)}/min`
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return DASH
  if (ratio === 0) return "0%"
  return `${(ratio * 100).toFixed(ratio < 0.1 ? 1 : 0)}%`
}

/** Seconds (not ticks) to `m:ss`. */
export function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds)) return DASH
  const seconds = Math.max(0, Math.floor(totalSeconds))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

export function pluralize(count: number, one: string, many = `${one}s`): string {
  return `${formatNumber(count)} ${count === 1 ? one : many}`
}
