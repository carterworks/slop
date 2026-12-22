import type { ModelInfo } from "@opencode/client"
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export type Outcome = "SUCCESS" | "PARTIAL" | "FAILED" | "UNKNOWN"

export interface BotUsage {
  names: string[]
  spawns: number
}

export interface RunStats {
  goal: string
  model: string
  outcome: Outcome
  startedAt: string
  finishedAt: string
  wallclockSeconds: number
  agentSeconds: number
  timedOut: boolean
  tokens: {
    total: number
    input: number
    output: number
    reasoning: number
    cacheRead: number
    cacheWrite: number
    promptTotal: number
  }
  cost: number
  computedCost: number | null
  pricing: ModelInfo["cost"] | null
  bots: BotUsage
  map: string | null
  video: string | null
}

// The host reports `input` as the fresh (non-cached) prompt portion and cache
// read/write separately. Rebuild the price from those parts and the model's
// per-million table, picking the context tier that covers the prompt.
export function estimateCost(
  tokens: RunStats["tokens"],
  pricing: ModelInfo["cost"] | null,
): number | null {
  if (!pricing || pricing.length === 0) return null
  const applicable =
    pricing
      .filter((tier) => !tier.tier || tier.tier.size <= tokens.promptTotal)
      .sort((a, b) => (b.tier?.size ?? 0) - (a.tier?.size ?? 0))[0] ?? pricing[0]
  if (!applicable) return null
  const cache = applicable.cache ?? { read: 0, write: 0 }
  return (
    (tokens.input * applicable.input +
      tokens.output * applicable.output +
      tokens.cacheRead * cache.read +
      tokens.cacheWrite * cache.write) /
    1_000_000
  )
}

export function botUsage(transcripts: string): BotUsage {
  const names = new Set<string>()
  let spawns = 0
  if (!existsSync(transcripts)) return { names: [], spawns }

  for (const file of readdirSync(transcripts).filter((name) => name.endsWith(".jsonl"))) {
    for (const line of readFileSync(join(transcripts, file), "utf8").split("\n")) {
      if (!line.includes("bot.spawn")) continue
      let event: { type?: unknown; bot?: unknown; username?: unknown }
      try {
        event = JSON.parse(line) as typeof event
      } catch {
        continue
      }
      if (event.type !== "bot.spawn") continue
      spawns++
      const name = typeof event.username === "string" ? event.username : event.bot
      if (typeof name === "string" && name.length > 0) names.add(name)
    }
  }
  return { names: [...names].sort(), spawns }
}

export function outcome(report: string): Outcome {
  const match = /^RESULT:\s*(SUCCESS|PARTIAL|FAILED)\b/m.exec(report)
  return match ? (match[1] as Outcome) : "UNKNOWN"
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  if (hours > 0) return `${hours}h ${minutes}m ${rest}s`
  if (minutes > 0) return `${minutes}m ${rest}s`
  return `${rest}s`
}

export function writeStats(runDir: string, stats: RunStats): void {
  try {
    writeFileSync(join(runDir, "stats.json"), `${JSON.stringify(stats, null, 2)}\n`)
  } catch {
    // Stats are a convenience; never fail a run over them.
  }
}
