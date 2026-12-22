import { spawn, type ChildProcess } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { basename, join, resolve, sep } from "node:path"
import type { FleetConfig } from "./config.ts"
import type { Sandbox } from "./runtime.ts"

export interface RunInfo {
  runId: string
  script: string
  args: string[]
  status: "running" | "exited" | "failed" | "stopped"
  startedAt: string
  exitCode: number | null
  signal: NodeJS.Signals | null
}

interface Run extends RunInfo {
  child: ChildProcess
  transcript: string
  stopRequested: boolean
}

export interface TranscriptPage {
  run: RunInfo
  lines: Array<unknown>
  nextIndex: number
  total: number
}

export class RunManager {
  readonly #sandbox: Sandbox
  readonly #config: FleetConfig
  readonly #runs = new Map<string, Run>()
  readonly #maxRuns: number
  #counter = 0

  constructor(sandbox: Sandbox, config: FleetConfig, maxRuns = 4) {
    this.#sandbox = sandbox
    this.#config = config
    this.#maxRuns = maxRuns
    mkdirSync(sandbox.transcripts, { recursive: true })
    mkdirSync(sandbox.tmp, { recursive: true })
  }

  start(scriptPath: string, args: string[] = []): RunInfo {
    const running = [...this.#runs.values()].filter((run) => run.status === "running").length
    if (running >= this.#maxRuns) {
      throw new Error(`already running ${running} scripts (max ${this.#maxRuns}); stop one first`)
    }
    const script = this.#resolveScript(scriptPath)
    const runId = `run-${++this.#counter}`
    const transcript = join(this.#sandbox.transcripts, `${runId}.jsonl`)
    writeFileSync(transcript, "")
    const env = this.#environment(runId, transcript)

    const child = spawn(
      process.execPath,
      [
        "--permission",
        `--allow-fs-read=${this.#sandbox.workspace}`,
        `--allow-fs-read=${this.#sandbox.runtime}`,
        `--allow-fs-write=${this.#sandbox.workspace}`,
        `--allow-fs-write=${this.#sandbox.transcripts}`,
        `--allow-fs-write=${this.#sandbox.tmp}`,
        `--require=${join(this.#sandbox.runtime, "sandbox.cjs")}`,
        script,
        ...args,
      ],
      {
        cwd: this.#sandbox.workspace,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    )

    const run: Run = {
      runId,
      script: this.#relative(script),
      args,
      status: "running",
      startedAt: new Date().toISOString(),
      exitCode: null,
      signal: null,
      child,
      transcript,
      stopRequested: false,
    }
    this.#runs.set(runId, run)
    this.#append(run, { type: "run.start", script: run.script, args })

    this.#capture(run, child.stdout, "stdout")
    this.#capture(run, child.stderr, "stderr")
    child.on("error", (error) => {
      this.#append(run, { type: "spawn-error", error: error.message })
      run.status = "failed"
    })
    child.on("close", (code, signal) => {
      run.exitCode = code
      run.signal = signal
      if (run.stopRequested) run.status = "stopped"
      else run.status = code === 0 ? "exited" : "failed"
      this.#append(run, { type: "exit", code, signal, status: run.status })
    })

    return this.#info(run)
  }

  stop(runId: string): RunInfo {
    const run = this.#require(runId)
    if (run.status !== "running") return this.#info(run)
    run.stopRequested = true
    try {
      run.child.kill("SIGTERM")
    } catch {
      // Already gone.
    }
    const timer = setTimeout(() => {
      if (run.child.exitCode === null) {
        try {
          run.child.kill("SIGKILL")
        } catch {
          // Already gone.
        }
      }
    }, 2000)
    timer.unref()
    return this.#info(run)
  }

  list(): RunInfo[] {
    return [...this.#runs.values()]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map((run) => this.#info(run))
  }

  read(runId: string, since = 0, limit = 200): TranscriptPage {
    const run = this.#require(runId)
    const raw = existsSync(run.transcript) ? readFileSync(run.transcript, "utf8") : ""
    const all = raw.split("\n").filter((line) => line.length > 0)
    const start = Math.min(Math.max(0, since), all.length)
    const slice = all.slice(start, start + Math.max(1, Math.min(limit, 500)))
    const lines = slice.map((line) => {
      try {
        return JSON.parse(line) as unknown
      } catch {
        return { type: "text", text: line }
      }
    })
    return { run: this.#info(run), lines, nextIndex: start + slice.length, total: all.length }
  }

  shutdown(): void {
    for (const run of this.#runs.values()) {
      if (run.status !== "running") continue
      run.stopRequested = true
      try {
        run.child.kill("SIGTERM")
      } catch {
        // Already gone.
      }
    }
    this.#runs.clear()
  }

  #resolveScript(path: string): string {
    const resolved = resolve(this.#sandbox.workspace, path)
    if (resolved !== this.#sandbox.workspace && !resolved.startsWith(`${this.#sandbox.workspace}${sep}`)) {
      throw new Error(`script path must stay inside workspace: ${path}`)
    }
    if (!existsSync(resolved)) throw new Error(`script not found: ${path}`)
    const real = realpathSync(resolved)
    if (!real.startsWith(`${this.#sandbox.workspace}${sep}`)) {
      throw new Error(`script resolves outside workspace: ${path}`)
    }
    if (!statSync(real).isFile()) throw new Error(`not a file: ${path}`)
    return real
  }

  #environment(runId: string, transcript: string): Record<string, string> {
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
      HOME: this.#sandbox.workspace,
      TMPDIR: this.#sandbox.tmp,
      LANG: process.env.LANG ?? "C.UTF-8",
      NODE_NO_WARNINGS: "1",
      MC_HOST: this.#config.host,
      MC_PORT: String(this.#config.port),
      MC_AUTH: this.#config.auth,
      FLEET_USERNAME_PREFIX: this.#config.usernamePrefix,
      FLEET_MAX_BOTS: String(this.#config.maxBots),
      FLEET_TRANSCRIPT: transcript,
      FLEET_RUN_ID: runId,
      FLEET_WORKSPACE: this.#sandbox.workspace,
    }
    if (this.#config.version) env.MC_VERSION = this.#config.version
    return env
  }

  #capture(run: Run, stream: NodeJS.ReadableStream | null, type: "stdout" | "stderr"): void {
    if (!stream) return
    let buffer = ""
    stream.setEncoding("utf8")
    stream.on("data", (chunk: string) => {
      buffer += chunk
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        if (line.length > 0) this.#append(run, { type, text: line })
      }
    })
    stream.on("end", () => {
      if (buffer.length > 0) this.#append(run, { type, text: buffer })
      buffer = ""
    })
  }

  #append(run: Run, event: Record<string, unknown>): void {
    try {
      appendFileSync(run.transcript, `${JSON.stringify({ ts: new Date().toISOString(), runId: run.runId, ...event })}\n`)
    } catch {
      // The transcript is best effort.
    }
  }

  #info(run: Run): RunInfo {
    return {
      runId: run.runId,
      script: run.script,
      args: run.args,
      status: run.status,
      startedAt: run.startedAt,
      exitCode: run.exitCode,
      signal: run.signal,
    }
  }

  #relative(path: string): string {
    return path.startsWith(`${this.#sandbox.workspace}${sep}`)
      ? path.slice(this.#sandbox.workspace.length + 1)
      : basename(path)
  }

  #require(runId: string): Run {
    const run = this.#runs.get(runId)
    if (!run) {
      const known = [...this.#runs.keys()]
      throw new Error(`unknown run "${runId}"${known.length ? `; runs: ${known.join(", ")}` : ""}`)
    }
    return run
  }
}
