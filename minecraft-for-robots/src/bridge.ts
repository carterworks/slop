import { OpenCode as ClientOpenCode } from "@opencode/client"
import type { CredentialEntry, ModelInfo, ProviderInfo } from "@opencode/client"
import { Plugin } from "@opencode/plugin"
import { readFileSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export interface EnvironmentBridge {
  plugin: ReturnType<typeof Plugin.define>
  defaultModel?: { providerID: string; id: string; variant?: string }
  url: string
  providers: number
  models: number
}

interface ProviderBundle {
  info: ProviderInfo
  models: ModelInfo[]
}

function serverUrls(): string[] {
  const urls = new Set<string>()
  if (process.env.OPENCODE_SERVER_URL) urls.add(process.env.OPENCODE_SERVER_URL.replace(/\/+$/, ""))

  try {
    for (const pid of readdirSync("/proc")) {
      if (!/^\d+$/.test(pid)) continue
      let cmdline = ""
      try {
        cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8")
      } catch {
        continue
      }
      if (!cmdline.includes("opencode2") || !cmdline.includes("serve")) continue
      const args = cmdline.split("\0")
      let port: string | undefined
      for (let index = 0; index < args.length; index++) {
        const arg = args[index]!
        if (arg.startsWith("--port=")) port = arg.slice("--port=".length)
        else if (arg === "--port") port = args[index + 1]
      }
      if (port && /^\d+$/.test(port)) urls.add(`http://127.0.0.1:${port}`)
    }
  } catch {
    // /proc is Linux-only; OPENCODE_SERVER_URL still works elsewhere.
  }

  return [...urls]
}

function tokenFromCredential(value: CredentialEntry["value"]): string | undefined {
  const record = value as Record<string, unknown>
  if (typeof record.expires === "number" && record.expires < Date.now()) return undefined
  if (typeof record.key === "string" && record.key.length > 0) return record.key
  if (typeof record.access === "string" && record.access.length > 0) return record.access
  return undefined
}

function dedupeModels(models: ModelInfo[]): ModelInfo[] {
  const seen = new Set<string>()
  return models.filter((model) => {
    if (seen.has(model.modelID)) return false
    seen.add(model.modelID)
    return true
  })
}

async function tryServer(url: string, password: string, directory: string): Promise<EnvironmentBridge | undefined> {
  const headers = {
    authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
  }
  const client = ClientOpenCode.make({ baseUrl: url, headers })
  const signal = () => AbortSignal.timeout(2500)

  let providers
  let models
  let credentials
  let defaultModel
  let sessionModel
  try {
    providers = await client.provider.list(undefined, { signal: signal() })
    models = await client.model.list({ location: { directory } }, { signal: signal() })
    credentials = await client.credential.list({ signal: signal() })
    defaultModel = await client.model.default({ location: { directory } }, { signal: signal() })
    const sessionID = process.env.OPENCODE_SESSION_ID
    if (sessionID) {
      const session = await client.session.get({ sessionID }, { signal: signal() }).catch(() => undefined)
      if (session?.model) {
        sessionModel = {
          providerID: session.model.providerID,
          id: session.model.id,
          variant: session.model.variant,
        }
      }
    }
  } catch {
    return undefined
  }

  const active = new Map<string, CredentialEntry>()
  for (const credential of credentials) {
    if (!credential.active) continue
    if (!active.has(credential.integrationID)) active.set(credential.integrationID, credential)
  }

  const bundles: ProviderBundle[] = []
  for (const provider of providers.data as ProviderInfo[]) {
    const credential = active.get(provider.integrationID ?? provider.id) ?? active.get(provider.id)
    if (!credential) continue
    const token = tokenFromCredential(credential.value)
    if (!token) continue
    const providerModels = dedupeModels(
      (models.data as ModelInfo[]).filter((model) => model.providerID === provider.id && model.enabled),
    )
    if (providerModels.length === 0) continue
    bundles.push({
      info: {
        ...provider,
        activation: "enabled",
        settings: { ...(provider.settings ?? {}), apiKey: token },
      },
      models: providerModels,
    })
  }
  if (bundles.length === 0) return undefined

  const plugin = Plugin.define({
    id: "opencode-existing-environment",
    async setup(ctx) {
      await ctx.provider.transform((editor) => {
        for (const bundle of bundles) {
          try {
            editor.add({ info: bundle.info as any, models: bundle.models as any })
          } catch {
            // A provider that cannot be imported is skipped; the rest still work.
          }
        }
      })
    },
  })

  const available = new Set(bundles.flatMap((bundle) => bundle.models.map((model) => `${model.providerID}/${model.modelID}`)))
  const candidates = [
    sessionModel,
    recentModel(),
    defaultModel.data ? { providerID: defaultModel.data.providerID, id: defaultModel.data.modelID } : undefined,
  ]
  const preferred = candidates.find((candidate) => candidate && available.has(`${candidate.providerID}/${candidate.id}`))
  return {
    plugin,
    defaultModel: preferred,
    url,
    providers: bundles.length,
    models: bundles.reduce((total, bundle) => total + bundle.models.length, 0),
  }
}

function recentModel(): { providerID: string; id: string; variant?: string } | undefined {
  try {
    const state = JSON.parse(readFileSync(join(homedir(), ".local/state/opencode/model.json"), "utf8")) as {
      recent?: Array<{ providerID?: string; modelID?: string }>
      variant?: Record<string, string>
    }
    const first = state.recent?.[0]
    if (!first?.providerID || !first.modelID) return undefined
    const variant = state.variant?.[`${first.providerID}/${first.modelID}`]
    return { providerID: first.providerID, id: first.modelID, ...(variant ? { variant } : {}) }
  } catch {
    return undefined
  }
}

export async function connectExistingEnvironment(directory: string): Promise<EnvironmentBridge | undefined> {
  const password = process.env.OPENCODE_PASSWORD
  if (!password) return undefined

  let best: EnvironmentBridge | undefined
  for (const url of serverUrls()) {
    const bridge = await tryServer(url, password, directory).catch(() => undefined)
    if (!bridge) continue
    if (!best || bridge.providers + bridge.models > best.providers + best.models) best = bridge
  }
  return best
}
