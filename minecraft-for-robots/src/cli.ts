#!/usr/bin/env node
import { parseArgs } from "node:util"
import { createConnection } from "node:net"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { sleep } from "./util/async.ts"
import { SYSTEM_PROMPT, goalPrompt } from "./prompt.ts"
import { loadFleetConfig } from "./config.ts"
import { RunMap } from "./run-map.ts"
import { botUsage, estimateCost, formatDuration, outcome, writeStats, type RunStats } from "./stats.ts"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

interface Args {
  model?: string
  host: string
  port: number
  version?: string
  auth: "offline" | "microsoft"
  prefix: string
  maxBots: number
  timeoutMinutes: number
  runsDir: string
  listModels: boolean
  help: boolean
  goal: string
  map?: string
  mapFrames?: string
  videoSpeed: number
}

function printUsage(): void {
  console.log(`Usage: pnpm start -- [options] "<goal>"

Create a sandboxed coding agent that writes and runs Minecraft bot scripts.
The agent has no shell and no direct world access; it can only read/write its
workspace, run bot scripts, and read their transcripts.

Options:
  -m, --model <provider/model>  Agent model (env OPENCODE_MODEL)
      --host <host>             Minecraft server host (env MC_HOST, default 127.0.0.1)
      --port <port>             Minecraft server port (env MC_PORT, default 25565)
      --version <version>       Protocol version override (env MC_VERSION, default auto)
      --auth <mode>             offline or microsoft (env MC_AUTH, default offline)
      --prefix <prefix>         Bot username prefix (env FLEET_USERNAME_PREFIX, default bot_)
      --max-bots <n>            Per-script bot cap (env FLEET_MAX_BOTS, default 6)
  -t, --timeout <minutes>       Wall-clock budget (default 30)
  -r, --runs <dir>              Run output directory (default <repo>/runs; must be durable)
      --map <dir>               Render a final map frame from a server data directory or world
                                (env MC_MAP_DIR); the image is saved under the run directory
      --map-frames <dir>        Server frame directory to include in the run video
                                (env MC_MAP_FRAMES)
      --video-speed <x>         Run video speed, e.g. 5, 10, 20 (env MC_VIDEO_SPEED, default 1)
      --list-models             List available provider/model pairs and exit
  -h, --help                    Show this help

Examples:
  pnpm start -- "Gather 64 oak logs and build a 5x5 shelter"
  pnpm start -- --model opencode/grok-code --timeout 20 "Find and kill 3 zombies"
`)
}

function parseNumber(value: string | undefined, fallback: number, min: number, max: number, name: string): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be a number between ${min} and ${max}`)
  }
  return parsed
}

function parse(): Args {
  const argv = process.argv.slice(2)
  if (argv[0] === "--") argv.shift()
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      model: { type: "string", short: "m" },
      host: { type: "string" },
      port: { type: "string" },
      version: { type: "string" },
      auth: { type: "string" },
      prefix: { type: "string" },
      "max-bots": { type: "string" },
      timeout: { type: "string", short: "t" },
      runs: { type: "string", short: "r" },
      map: { type: "string" },
      "map-frames": { type: "string" },
      "video-speed": { type: "string" },
      "list-models": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  const auth = (values.auth ?? process.env.MC_AUTH ?? "offline") as string
  if (auth !== "offline" && auth !== "microsoft") throw new Error("--auth must be offline or microsoft")
  return {
    model: values.model ?? process.env.OPENCODE_MODEL,
    host: values.host ?? process.env.MC_HOST ?? "127.0.0.1",
    port: parseNumber(values.port ?? process.env.MC_PORT, 25565, 1, 65535, "--port"),
    version: values.version ?? process.env.MC_VERSION,
    auth,
    prefix: values.prefix ?? process.env.FLEET_USERNAME_PREFIX ?? "bot_",
    maxBots: parseNumber(values["max-bots"] ?? process.env.FLEET_MAX_BOTS, 6, 1, 32, "--max-bots"),
    timeoutMinutes: parseNumber(values.timeout, 30, 0.1, 24 * 60, "--timeout"),
    runsDir: resolve(values.runs ?? join(ROOT, "runs")),
    listModels: values["list-models"] === true,
    help: values.help === true,
    goal: positionals.join(" ").trim(),
    map: values.map ?? process.env.MC_MAP_DIR,
    mapFrames: values["map-frames"] ?? process.env.MC_MAP_FRAMES,
    videoSpeed: parseNumber(values["video-speed"] ?? process.env.MC_VIDEO_SPEED, 1, 0.1, 100, "--video-speed"),
  }
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "goal"
  )
}

function stamp(): string {
  return `${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}Z`
}

// Run artifacts are the API, so they must outlive the boot and the shell.
function temporary(dir: string): boolean {
  const temp = tmpdir()
  const roots = existsSync(temp) ? [temp, realpathSync(temp)] : [temp]
  return roots.some((root) => {
    const rel = relative(root, dir)
    return !rel.startsWith("..") && !isAbsolute(rel)
  })
}

let activeMap: RunMap | null = null
let mapShown = false
let videoShown = false

function showMap(image: string | null): void {
  if (!image || mapShown) return
  mapShown = true
  console.log(`map: ${image}`)
}

function showVideo(video: string | null): void {
  if (!video || videoShown) return
  videoShown = true
  console.log(`video: ${video}`)
}

async function checkTcp(host: string, port: number): Promise<void> {
  await new Promise<void>((resolveCheck, reject) => {
    const socket = createConnection({ host, port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error(`timed out connecting to ${host}:${port}`))
    }, 3000)
    socket.once("connect", () => {
      clearTimeout(timer)
      socket.destroy()
      resolveCheck()
    })
    socket.once("error", (error) => {
      clearTimeout(timer)
      socket.destroy()
      reject(new Error(`cannot reach Minecraft server at ${host}:${port}: ${error.message}`))
    })
  })
}

function configContent(): string {
  return JSON.stringify({
    "$schema": "https://opencode.ai/config.json",
    default_agent: "fleet",
    agents: {
      fleet: {
        description: "Minecraft fleet engineer: writes and runs sandboxed bot scripts",
        mode: "primary",
        system: SYSTEM_PROMPT,
        steps: 500,
        permissions: [
          { action: "*", resource: "*", effect: "deny" },
          { action: "fleet_*", resource: "*", effect: "allow" },
        ],
      },
    },
  })
}

async function modelsMode(): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "opencode-models-"))
  process.env.XDG_CONFIG_HOME = join(dir, ".opencode-config")
  process.chdir(dir)
  const [{ startOpencode, listModels }, { connectExistingEnvironment }] = await Promise.all([
    import("./opencode.ts"),
    import("./bridge.ts"),
  ])
  const bridge = await connectExistingEnvironment(dir)
  if (bridge) {
    console.log(`existing opencode2: ${bridge.providers} providers, ${bridge.models} models from ${bridge.url}`)
  } else {
    console.log("no existing opencode2 credentials found; listing the host's built-in models")
  }
  const host = await startOpencode({
    runDir: dir,
    configContent: JSON.stringify({ project: false }),
    plugins: bridge ? [bridge.plugin] : [],
  })
  try {
    await listModels(host, dir)
  } finally {
    await host.close()
  }
  return 0
}

async function main(): Promise<number> {
  const wallStarted = Date.now()
  const startedAt = new Date(wallStarted).toISOString()
  const [major, minor] = process.versions.node.split(".").map(Number)
  if (major! < 22 || (major === 22 && minor! < 18)) {
    console.error(`Node 22.18+ is required (found ${process.version}) for native TypeScript execution.`)
    return 2
  }

  let args: Args
  try {
    args = parse()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    printUsage()
    return 2
  }

  if (args.help || (!args.listModels && !args.goal)) {
    printUsage()
    return args.help ? 0 : 2
  }

  if (args.listModels) return modelsMode()

  if (temporary(args.runsDir)) {
    console.error(`run output would not survive a reboot: ${args.runsDir} is inside ${tmpdir()}`)
    console.error(`pass --runs <durable dir> (default: ${join(ROOT, "runs")})`)
    return 2
  }

  try {
    await checkTcp(args.host, args.port)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    console.error("Start the Minecraft server first (see README), or pass --host/--port.")
    return 1
  }

  const runDir = join(args.runsDir, `${stamp()}-${slug(args.goal)}`)
  mkdirSync(runDir, { recursive: true })
  activeMap = new RunMap({
    runDir,
    source: args.map,
    frames: args.mapFrames,
    goal: args.goal,
    startedAt,
    speed: args.videoSpeed,
  })
  const config = loadFleetConfig({
    ...process.env,
    MC_HOST: args.host,
    MC_PORT: String(args.port),
    MC_VERSION: args.version,
    MC_AUTH: args.auth,
    FLEET_USERNAME_PREFIX: args.prefix,
    FLEET_MAX_BOTS: String(args.maxBots),
  })

  // The SDK reads the config directory when it is imported, so isolate it from
  // the user's global agents/MCP servers before loading the host module.
  process.env.XDG_CONFIG_HOME = join(runDir, ".opencode-config")
  const [{ prepareSandbox }, { RunManager }] = await Promise.all([import("./runtime.ts"), import("./runs.ts")])

  console.log("preparing sandbox and bot runtime")
  const sandbox = prepareSandbox(runDir, config)
  process.chdir(sandbox.workspace)
  const [{ createFleetPlugin }, { startOpencode, resolveModel, printEventStream, collect }, { connectExistingEnvironment }] =
    await Promise.all([import("./plugin.ts"), import("./opencode.ts"), import("./bridge.ts")])
  const runs = new RunManager(sandbox, config)
  const bridge = await connectExistingEnvironment(sandbox.workspace)
  if (bridge) {
    console.log(`existing opencode2: ${bridge.providers} providers, ${bridge.models} models from ${bridge.url}`)
  } else {
    console.log("no existing opencode2 credentials found; using the host's built-in models")
  }
  let modelName = "unknown"
  let modelPricing: RunStats["pricing"] = null
  let agentStarted = wallStarted
  let finished = false

  const failureStats = (): RunStats => {
    const ended = Date.now()
    return {
      goal: args.goal,
      model: modelName,
      outcome: "FAILED",
      startedAt,
      finishedAt: new Date(ended).toISOString(),
      wallclockSeconds: Math.round((ended - wallStarted) / 1000),
      agentSeconds: Math.round((ended - agentStarted) / 1000),
      timedOut: false,
      tokens: {
        total: 0,
        input: 0,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
        promptTotal: 0,
      },
      cost: 0,
      computedCost: null,
      pricing: modelPricing,
      bots: botUsage(join(runDir, "transcripts")),
      map: null,
      video: null,
    }
  }

  const onSignal = () => {
    runs.shutdown()
    const stats = failureStats()
    stats.map = activeMap?.render() ?? null
    writeStats(runDir, stats)
    stats.video = activeMap?.video(stats) ?? null
    writeStats(runDir, stats)
    showMap(stats.map)
    showVideo(stats.video)
    process.exit(130)
  }
  process.once("SIGINT", onSignal)
  process.once("SIGTERM", onSignal)
  const stop = { value: false }
  const controller = new AbortController()
  let exitCode = 0

  writeFileSync(
    join(runDir, "run.json"),
    `${JSON.stringify(
      {
        goal: args.goal,
        workspace: sandbox.workspace,
        runtime: sandbox.runtime,
        host: args.host,
        port: args.port,
        maxBots: args.maxBots,
        timeoutMinutes: args.timeoutMinutes,
        map: args.map,
        mapFrames: args.mapFrames,
        videoSpeed: args.videoSpeed,
        startedAt,
      },
      null,
      2,
    )}\n`,
  )
  writeFileSync(join(sandbox.workspace, "goal.txt"), `${args.goal}\n`)

  console.log(`sandbox: ${sandbox.workspace}`)
  console.log("commander: starting opencode sdk host")
  const plugins = [createFleetPlugin(sandbox, runs)]
  if (bridge) plugins.unshift(bridge.plugin)
  let host: Awaited<ReturnType<typeof startOpencode>> | null = null

  try {
    host = await startOpencode({
      runDir,
      configContent: configContent(),
      plugins,
    })
    const instance = host
    const resolved = await resolveModel(instance, sandbox.workspace, args.model, bridge?.defaultModel)
    const model = resolved.model
    modelPricing = resolved.pricing
    modelName = `${model.providerID}/${model.id}${model.variant ? `#${model.variant}` : ""}`
    console.log(`commander model: ${modelName}`)
    console.log(`run: ${runDir}`)

    const session = await instance.sessions.create({
      agent: "fleet",
      model,
      location: { directory: sandbox.workspace },
      title: `fleet: ${args.goal.slice(0, 80)}`,
    })

    printEventStream(instance, session.id, stop, controller.signal)

    agentStarted = Date.now()
    let promptError: unknown
    try {
      await instance.sessions.prompt({
        sessionID: session.id,
        text: goalPrompt(args.goal, {
          maxBots: args.maxBots,
          timeoutMinutes: args.timeoutMinutes,
          host: args.host,
          port: args.port,
        }),
      })
    } catch (error) {
      promptError = error
    }

    let timedOut = false
    if (!promptError) {
      const wait = instance.experimental.session.wait({ sessionID: session.id })
      const outcome = await Promise.race([
        wait.then(() => "done" as const),
        sleep(args.timeoutMinutes * 60_000).then(() => "timeout" as const),
      ])
      if (outcome === "timeout") {
        timedOut = true
        console.log(`\n! wall-clock budget reached; stopping the commander`)
        await instance.sessions.interrupt({ sessionID: session.id }).catch(() => undefined)
        await Promise.race([wait, sleep(10_000)])
      }
    }

    stop.value = true
    controller.abort()
    runs.shutdown()
    await sleep(300)

    const result = await collect(instance, session.id)
    writeFileSync(join(runDir, "messages.json"), `${JSON.stringify(result.messages, null, 2)}\n`)
    writeFileSync(join(runDir, "transcript.md"), `# ${args.goal}\n\n${result.transcript}\n`)
    writeFileSync(join(runDir, "result.md"), `${result.report || "(the commander produced no final text)"}\n`)
    const ended = Date.now()
    const elapsed = Math.round((ended - agentStarted) / 1000)
    const bots = botUsage(sandbox.transcripts)
    const map = activeMap.render()
    const idle = result.messages.filter((message) => message.type === "idle").at(-1)
    const reported = outcome(result.report)
    const failed = timedOut || promptError !== undefined || (idle?.type === "idle" && idle.outcome === "failed")
    const promptTotal = result.inputTokens + result.cacheReadTokens + result.cacheWriteTokens
    const tokens = {
      total: promptTotal + result.outputTokens,
      input: result.inputTokens,
      output: result.outputTokens,
      reasoning: result.reasoningTokens,
      cacheRead: result.cacheReadTokens,
      cacheWrite: result.cacheWriteTokens,
      promptTotal,
    }
    const stats: RunStats = {
      goal: args.goal,
      model: modelName,
      outcome: reported === "UNKNOWN" && failed ? "FAILED" : reported,
      startedAt,
      finishedAt: new Date(ended).toISOString(),
      wallclockSeconds: Math.round((ended - wallStarted) / 1000),
      agentSeconds: elapsed,
      timedOut,
      tokens,
      cost: result.cost,
      computedCost: estimateCost(tokens, modelPricing),
      pricing: modelPricing,
      bots,
      map,
      video: null,
    }
    if (args.map) console.log("video: composing the run video")
    writeStats(runDir, stats)
    const video = activeMap.video(stats)
    stats.video = video
    writeStats(runDir, stats)
    finished = true

    console.log(`\n${"-".repeat(72)}`)
    console.log(result.report || "(the commander produced no final text)")
    console.log("-".repeat(72))
    console.log(`run: ${runDir}`)
    console.log(`workspace: ${sandbox.workspace}`)
    console.log(`model: ${modelName}`)
    console.log(`result: ${stats.outcome}`)
    console.log(`wallclock: ${formatDuration(stats.wallclockSeconds)}${timedOut ? " (timeout)" : ""}`)
    console.log(`agent: ${formatDuration(elapsed)}`)
    console.log(
      `tokens: ${stats.tokens.total.toLocaleString("en-US")} total (input ${stats.tokens.input.toLocaleString("en-US")} fresh + ` +
        `${stats.tokens.cacheRead.toLocaleString("en-US")} cache read + ${stats.tokens.cacheWrite.toLocaleString("en-US")} cache write; ` +
        `output ${stats.tokens.output.toLocaleString("en-US")}, reasoning ${stats.tokens.reasoning.toLocaleString("en-US")})`,
    )
    const tier = modelPricing?.[0]
    console.log(
      `pricing: ${
        tier
          ? `$${tier.input}/M in, $${tier.output}/M out, $${tier.cache?.read ?? 0}/M cache read, $${tier.cache?.write ?? 0}/M cache write`
          : "unknown"
      }${modelPricing && modelPricing.length > 1 ? ` (${modelPricing.length} tiers in stats.json)` : ""}`,
    )
    console.log(
      `cost: ${result.cost.toFixed(6)} sdk${stats.computedCost === null ? "" : `, ${stats.computedCost.toFixed(6)} computed`}`,
    )
    console.log(
      `bots: ${bots.names.length}${bots.names.length ? ` (${bots.names.join(", ")})` : ""} over ${bots.spawns} spawn(s)`,
    )
    showMap(map)
    showVideo(video)
    if (timedOut) exitCode = 1
    if (promptError) {
      console.error(`commander error: ${promptError instanceof Error ? promptError.message : String(promptError)}`)
      exitCode = 1
    }
    if (idle?.type === "idle" && idle.outcome === "failed") {
      exitCode = 1
      if (idle.error) console.error(`commander error: ${idle.error.message}`)
    }    return exitCode
  } finally {
    stop.value = true
    controller.abort()
    runs.shutdown()
    try {
      await host?.close()
    } finally {
      if (!finished) {
        const stats = failureStats()
        stats.map = activeMap?.render() ?? null
        writeStats(runDir, stats)
        stats.video = activeMap?.video(stats) ?? null
        writeStats(runDir, stats)
        console.log(`\n${"-".repeat(72)}`)
        console.log("run ended before the commander produced a result")
        console.log(`wallclock: ${formatDuration(stats.wallclockSeconds)}`)
        console.log(
          `bots: ${stats.bots.names.length}${stats.bots.names.length ? ` (${stats.bots.names.join(", ")})` : ""} over ${stats.bots.spawns} spawn(s)`,
        )
        showMap(stats.map)
        showVideo(stats.video)
      }
    }
  }
}

const code = await main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  showMap(activeMap?.render() ?? null)
  return 1
})
process.exit(code)
