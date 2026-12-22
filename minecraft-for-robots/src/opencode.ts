import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { OpenCode } from "@opencode/sdk"
import type { OpenCodeEvent } from "@opencode/sdk"
import type { ModelInfo, SessionMessageInfo } from "@opencode/client"
import type { Plugin } from "@opencode/plugin"

export type Host = OpenCode.Interface
export type ModelRef = { providerID: string; id: string; variant?: string }

export async function startOpencode(options: {
  runDir: string
  configContent: string
  plugins: ReadonlyArray<ReturnType<typeof Plugin.define>>
}): Promise<Host> {
  const configDir = join(options.runDir, ".opencode-config")
  mkdirSync(configDir, { recursive: true })
  process.env.XDG_CONFIG_HOME = configDir

  return OpenCode.create({
    config: {
      project: false,
      content: options.configContent,
      database: { path: join(options.runDir, "opencode.db") },
    },
    plugins: options.plugins,
  })
}

function parseModel(spec: string): ModelRef {
  const slash = spec.indexOf("/")
  if (slash < 0) throw new Error(`model must be provider/model, got "${spec}"`)
  const providerID = spec.slice(0, slash)
  const rest = spec.slice(slash + 1)
  const hash = rest.indexOf("#")
  if (hash < 0) return { providerID, id: rest }
  return { providerID, id: rest.slice(0, hash), variant: rest.slice(hash + 1) }
}

function modelName(model: ModelInfo): string {
  return `${model.providerID}/${model.modelID}`
}

function isFree(model: ModelInfo): boolean {
  return model.cost.length > 0 && model.cost.every((tier) => tier.input === 0 && tier.output === 0)
}

export interface ResolvedModel {
  model: ModelRef
  pricing: ModelInfo["cost"]
}

export async function resolveModel(
  host: Host,
  runDir: string,
  requested?: string,
  preferred?: ModelRef,
): Promise<ResolvedModel> {
  const models = ((await host.model.list({ location: { directory: runDir } })).data as ModelInfo[]).filter(
    (model: ModelInfo) => model.enabled && model.capabilities.tools,
  )
  if (models.length === 0) {
    throw new Error("no tool-capable models are available; run `pnpm start -- --list-models` and connect a provider")
  }

  if (!requested && preferred) {
    const match = models.find((model) => model.providerID === preferred.providerID && model.modelID === preferred.id)
    if (match) return { model: preferred, pricing: match.cost }
  }

  if (requested) {
    const parsed = parseModel(requested)
    const match = models.find((model: ModelInfo) => model.providerID === parsed.providerID && model.modelID === parsed.id)
    if (!match) {
      throw new Error(
        `model "${requested}" is not available; try one of: ${models.slice(0, 10).map(modelName).join(", ")}`,
      )
    }
    if (isFree(match)) {
      console.warn(`warning: ${requested} is a free model and may be rate-limited`)
    }
    return { model: parsed, pricing: match.cost }
  }

  for (const candidate of [
    "opencode-go/deepseek-v4.1-flash",
    "opencode-go/glm-5.3-flash",
    "opencode/grok-code",
    "opencode/big-pickle",
    "opencode/glm-5.3-flash",
    "opencode/claude-sonnet-4-5",
    "openai/gpt-5.6-luna",
  ]) {
    const parsed = parseModel(candidate)
    const match = models.find((model: ModelInfo) => model.providerID === parsed.providerID && model.modelID === parsed.id)
    if (match) {
      if (isFree(match)) {
        console.warn(`warning: defaulting to free model ${candidate}; pass --model to choose another`)
      }
      return { model: parsed, pricing: match.cost }
    }
  }

  const first = models[0]!
  console.warn(`warning: defaulting to ${modelName(first)}; pass --model to choose another`)
  return { model: { providerID: first.providerID, id: first.modelID }, pricing: first.cost }
}

export async function listModels(host: Host, runDir: string): Promise<void> {
  const models = (await host.model.list({ location: { directory: runDir } })).data as ModelInfo[]
  const sorted = [...models].sort((a, b) => modelName(a).localeCompare(modelName(b)))
  for (const model of sorted) {
    console.log(
      `${modelName(model)}${model.enabled ? "" : "  (disabled)"}${isFree(model) ? "  (free)" : ""}  ${model.name}`,
    )
  }
}

function contentText(content: ReadonlyArray<{ type: string; text?: string; name?: string; uri?: string }>): string {
  return content
    .map((part) => (part.type === "text" ? (part.text ?? "") : `[${part.type} ${part.name ?? part.uri ?? ""}]`))
    .join("\n")
}

export function summarize(value: unknown, max = 320): string {
  const text = typeof value === "string" ? value : JSON.stringify(value)
  if (!text) return ""
  const oneLine = text.replace(/\s+/g, " ").trim()
  return oneLine.length > max ? `${oneLine.slice(0, max)}...` : oneLine
}

export function printEventStream(host: Host, sessionID: string, stop: { value: boolean }, signal: AbortSignal): void {
  const names = new Map<string, string>()

  void (async () => {
    try {
      for await (const event of host.events.subscribe({ signal })) {
        if (stop.value) break
        const data = "data" in event ? (event.data as { sessionID?: string }) : undefined
        if (data?.sessionID !== sessionID) continue

        if (event.type === "session.text.delta") {
          process.stdout.write(event.data.delta)
        } else if (event.type === "session.text.ended") {
          process.stdout.write("\n")
        } else if (event.type === "session.tool.input.started") {
          names.set(event.data.id, event.data.name)
          process.stdout.write(`\n→ ${event.data.name} `)
        } else if (event.type === "session.tool.called") {
          const input = summarize(event.data.input, 240)
          if (input && input !== "{}") process.stdout.write(input)
        } else if (event.type === "session.tool.success") {
          process.stdout.write(`\n  ✓ ${summarize(contentText(event.data.content), 420)}\n`)
        } else if (event.type === "session.tool.failed") {
          process.stdout.write(`\n  ✗ ${event.data.error.message}\n`)
        } else if (event.type === "session.retry.scheduled") {
          process.stdout.write(`\n… retry ${event.data.attempt}: ${event.data.error.message}\n`)
        } else if (event.type === "session.execution.failed") {
          process.stdout.write(`\n! ${event.data.error.message}\n`)
        } else if (event.type === "session.idle") {
          break
        }
      }
    } catch (error) {
      if (!stop.value && !signal.aborted) {
        console.error(`event stream ended: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  })()
}

type Message = Awaited<ReturnType<Host["sessions"]["context"]>>[number]

export interface RunResult {
  messages: Message[]
  transcript: string
  report: string
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  cost: number
}

export async function collect(host: Host, sessionID: string): Promise<RunResult> {
  const messages = await host.sessions.context({ sessionID })
  const lines: string[] = []
  const texts: string[] = []
  const totals = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }

  for (const message of messages) {
    if (message.type === "user") {
      lines.push(`## user\n\n${message.text}\n`)
      continue
    }
    if (message.type === "idle") {
      lines.push(`> ${message.outcome}${message.error ? `: ${message.error.message}` : ""}\n`)
      continue
    }
    if (message.type !== "assistant") continue

    lines.push(`## assistant · ${message.agent} · ${message.model.providerID}/${message.model.id}`)
    for (const part of message.content) {
      if (part.type === "text") {
        lines.push(part.text)
        texts.push(part.text)
      } else if (part.type === "reasoning") {
        lines.push(`<details><summary>reasoning</summary>\n\n${part.text}\n\n</details>`)
      } else if (part.type === "tool") {
        lines.push(`- tool \`${part.name}\` (${part.state.status})`)
        if (part.state.status === "streaming") {
          lines.push(`  input: \`${summarize(part.state.input, 2000)}\``)
        } else if (part.state.status === "running") {
          lines.push(`  input: \`${summarize(part.state.input, 2000)}\``)
        } else if (part.state.status === "completed") {
          lines.push(`  input: \`${summarize(part.state.input, 2000)}\``)
          lines.push(`  output: \`${summarize(contentText(part.state.content), 3000)}\``)
        } else if (part.state.status === "error") {
          lines.push(`  input: \`${summarize(part.state.input, 2000)}\``)
          lines.push(`  error: \`${summarize(part.state.error.message, 2000)}\``)
        }
      }
    }
    if (message.error) lines.push(`! ${message.error.message}`)
    if (message.tokens) {
      totals.input += message.tokens.input
      totals.output += message.tokens.output
      totals.reasoning += message.tokens.reasoning
      totals.cacheRead += message.tokens.cache?.read ?? 0
      totals.cacheWrite += message.tokens.cache?.write ?? 0
    }
    totals.cost += message.cost ?? 0
    lines.push(
      `\n_cost ${message.cost ?? 0}; tokens in ${message.tokens?.input ?? 0}, out ${message.tokens?.output ?? 0}, ` +
        `reasoning ${message.tokens?.reasoning ?? 0}, cache read ${message.tokens?.cache?.read ?? 0}, ` +
        `cache write ${message.tokens?.cache?.write ?? 0}_\n`,
    )
  }

  const report = [...texts].reverse().find((text) => text.includes("RESULT:")) ?? texts.at(-1) ?? ""
  return {
    messages,
    transcript: lines.join("\n"),
    report: report.trim(),
    inputTokens: totals.input,
    outputTokens: totals.output,
    reasoningTokens: totals.reasoning,
    cacheReadTokens: totals.cacheRead,
    cacheWriteTokens: totals.cacheWrite,
    cost: totals.cost,
  }
}

export type { OpenCodeEvent }
