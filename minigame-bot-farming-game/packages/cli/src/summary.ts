import type { GameId, GameView } from "@farm/sim"

export const GAME_ORDER = ["hop", "stack", "lanes", "catch"] as const satisfies readonly GameId[]

export interface RunSummary {
  readonly cash: number
  readonly siteBalance: number
  readonly lifetimeEarnings: number
  readonly earningsPerMinute: number
  readonly devices: number
  readonly adsCompleted: number
  readonly bestScores: Partial<Record<GameId, number>>
  readonly ticks: number
  readonly simulatedMinutes: number
  readonly wallMs: number
  /** Simulated minutes per wall-clock minute. */
  readonly speed: number
}

export const summarize = (view: GameView, options: { readonly wallMs: number; readonly ticks: number }): RunSummary => {
  const bestScores: Partial<Record<GameId, number>> = {}
  for (const id of GAME_ORDER) {
    const score = view.stats.bestScores[id]
    if (score !== undefined) bestScores[id] = score
  }
  const simulatedMinutes = options.ticks / 3600
  return {
    cash: view.cash,
    siteBalance: view.siteBalance,
    lifetimeEarnings: view.lifetimeEarnings,
    earningsPerMinute: view.earningsPerMinute,
    devices: view.devices.filter((device) => device.id !== "personal").length,
    adsCompleted: view.stats.adsCompleted,
    bestScores,
    ticks: options.ticks,
    simulatedMinutes,
    wallMs: options.wallMs,
    speed: options.wallMs > 0 ? simulatedMinutes / (options.wallMs / 60_000) : 0,
  }
}

const money = (value: number) => `$${value.toFixed(2)}`

export const formatSummary = (summary: RunSummary): string => {
  const best = GAME_ORDER.flatMap((id) => {
    const score = summary.bestScores[id]
    return score === undefined ? [] : [`${id} ${score}`]
  }).join(" · ")
  const rows: ReadonlyArray<readonly [string, string]> = [
    ["cash", money(summary.cash)],
    ["PlayCash", money(summary.siteBalance)],
    ["lifetime", money(summary.lifetimeEarnings)],
    ["$/min", money(summary.earningsPerMinute)],
    ["devices", String(summary.devices)],
    ["ads", String(summary.adsCompleted)],
    ["best scores", best || "—"],
    ["simulated", `${summary.simulatedMinutes.toFixed(2)} min (${summary.ticks.toLocaleString("en-US")} ticks)`],
    ["wall", `${(summary.wallMs / 1000).toFixed(2)} s`],
    ["speed", `${summary.speed.toFixed(1)}× realtime`],
  ]
  const width = Math.max(...rows.map(([label]) => label.length))
  return rows.map(([label, value]) => `${label.padEnd(width)}  ${value}`).join("\n")
}

export const toJson = (summary: RunSummary): string => JSON.stringify(summary, null, 2)
