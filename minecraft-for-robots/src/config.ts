export interface FleetConfig {
  host: string
  port: number
  version?: string
  auth: "offline" | "microsoft"
  usernamePrefix: string
  maxBots: number
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? "", 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

export function loadFleetConfig(env: NodeJS.ProcessEnv = process.env): FleetConfig {
  const auth = env.MC_AUTH === "microsoft" ? "microsoft" : "offline"
  return {
    host: env.MC_HOST ?? "127.0.0.1",
    port: int(env.MC_PORT, 25565, 1, 65535),
    version: env.MC_VERSION || undefined,
    auth,
    usernamePrefix: env.FLEET_USERNAME_PREFIX ?? "bot_",
    maxBots: int(env.FLEET_MAX_BOTS, 6, 1, 32),
  }
}
