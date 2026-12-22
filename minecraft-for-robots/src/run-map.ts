import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { formatDuration, type RunStats } from "./stats.ts"

const renderer = fileURLToPath(new URL("../tools/map.mjs", import.meta.url))

function newest(directory: string): string | null {
  if (!existsSync(directory)) return null
  const entries = readdirSync(directory)
    .filter((name) => name.startsWith("mc-"))
    .sort()
  const latest = entries.at(-1)
  return latest ? join(directory, latest) : null
}

export function resolveSnapshot(source: string): string | null {
  const path = resolve(source)
  if (!existsSync(path)) return null
  const snapshots = join(path, ".zfs", "snapshot")
  if (existsSync(snapshots)) return newest(snapshots) ?? path
  if (!existsSync(join(path, "world")) && !existsSync(join(path, "level.dat"))) {
    return newest(path) ?? path
  }
  return path
}

function imageWidth(path: string): number {
  try {
    const width = readFileSync(path).subarray(0, 24).readUInt32BE(16)
    return width > 0 ? width : 960
  } catch {
    return 960
  }
}

export interface RunMapOptions {
  runDir: string
  source?: string
  frames?: string
  goal: string
  startedAt: string
  speed?: number
}

export class RunMap {
  readonly #runDir: string
  readonly #source: string | undefined
  readonly #frames: string | undefined
  readonly #goal: string
  readonly #startedAt: string
  readonly #speed: number
  #image: string | null = null
  #rendered = false
  #video: string | null = null
  #composed = false

  constructor(options: RunMapOptions) {
    this.#runDir = options.runDir
    this.#source = options.source
    this.#frames = options.frames
    this.#goal = options.goal
    this.#startedAt = options.startedAt
    this.#speed = options.speed ?? 1
  }

  // Renders one frame of the world as it stands when the run ends. Called on
  // success and on failure, and idempotent so both paths can call it.
  render(): string | null {
    if (this.#rendered) return this.#image
    this.#rendered = true
    if (!this.#source) return null

    const snapshot = resolveSnapshot(this.#source)
    if (!snapshot) {
      console.error(`map: ${this.#source} does not exist; skipping the map`)
      return null
    }

    const isWorld = existsSync(join(snapshot, "level.dat"))
    const frames = join(this.#runDir, "map")
    const sharedBounds = this.#framesDir()
    if (sharedBounds) {
      const source = join(sharedBounds, ".bounds.json")
      const target = join(frames, ".bounds.json")
      if (existsSync(source) && !existsSync(target)) {
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(source, target)
      }
    }
    const args = [renderer, "frame", "--out", frames, "--name", "final"]
    if (isWorld) args.push("--world", snapshot)
    else args.push("--snapshot", snapshot)

    if (!this.#run(args, 120_000, "map")) return null

    const image = join(frames, "final.png")
    if (!existsSync(image)) {
      console.error("map: render produced no image")
      return null
    }
    this.#image = image
    return image
  }

  // Title card (the goal), the frames recorded during the run, the final frame,
  // then a stats card. Called on success and failure like render().
  video(stats: RunStats): string | null {
    if (this.#composed) return this.#video
    this.#composed = true
    const image = this.render()
    if (!image) return null

    const mapDir = join(this.#runDir, "map")
    const width = imageWidth(image)
    const titleCard = join(mapDir, "title.png")
    const statsCard = join(mapDir, "stats.png")
    const started = new Date(this.#startedAt)
    const startedMs = started.getTime()
    const startedLabel = Number.isFinite(startedMs)
      ? `${started.toISOString().slice(0, 16).replace("T", " ")} UTC`
      : ""

    if (
      !this.#card(titleCard, "MINECRAFT FOR ROBOTS", this.#goal, [], `GOAL · ${startedLabel}`, width) ||
      !this.#card(
        statsCard,
        "RUN STATS",
        `RESULT: ${stats.outcome}`,
        [
          `WALLCLOCK   ${formatDuration(stats.wallclockSeconds)}`,
          `INPUT       ${stats.tokens.input.toLocaleString("en-US")}`,
          `CACHE READ  ${stats.tokens.cacheRead.toLocaleString("en-US")}`,
          `CACHE WRITE ${stats.tokens.cacheWrite.toLocaleString("en-US")}`,
          `OUTPUT      ${stats.tokens.output.toLocaleString("en-US")}`,
          `BOTS        ${stats.bots.names.length}`,
          `COST        ${(stats.computedCost ?? stats.cost).toFixed(6)}`,
        ],
        `MODEL ${stats.model}`,
        width,
      )
    ) {
      return null
    }

    const framesDir = this.#framesDir()
    const transcripts = join(this.#runDir, "transcripts")
    const args = [
      renderer,
      "compose",
      "--out",
      join(this.#runDir, "map.mp4"),
      "--intro",
      titleCard,
      "--intro-seconds",
      "3",
      "--frame",
      image,
      "--frame-seconds",
      "2",
      "--outro",
      statsCard,
      "--outro-seconds",
      "4",
      "--speed",
      String(this.#speed),
      "--width",
      String(width),
    ]
    if (existsSync(transcripts)) args.push("--transcripts", transcripts)
    if (framesDir) {
      args.push(
        "--frames",
        framesDir,
        "--since",
        new Date(started.getTime() - 30_000).toISOString(),
        "--until",
        new Date().toISOString(),
        "--online-only",
      )
    }
    if (!this.#run(args, 300_000, "video")) return null

    const video = join(this.#runDir, "map.mp4")
    if (!existsSync(video)) {
      console.error("video: compose produced no file")
      return null
    }
    this.#video = video
    return video
  }

  #framesDir(): string | null {
    const candidates: string[] = []
    if (this.#frames) candidates.push(resolve(this.#frames))
    if (this.#source) {
      const source = resolve(this.#source).replace(/\/+$/, "")
      candidates.push(`${source}-map/frames`, join(source, "frames"), join(source, "map", "frames"))
    }
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    return null
  }

  #card(out: string, eyebrow: string, title: string, body: string[], footer: string, width: number): boolean {
    const args = [renderer, "card", "--out", out, "--eyebrow", eyebrow, "--title", title, "--footer", footer]
    if (body.length > 0) args.push("--body", body.join("\n"))
    args.push("--width", String(width))
    return this.#run(args, 60_000, "card")
  }

  #run(args: string[], timeout: number, label: string): boolean {
    const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout })
    if (result.error) {
      console.error(`${label}: ${result.error.message}`)
      return false
    }
    if (result.status !== 0) {
      const output = (result.stderr || result.stdout || "").trim().split("\n")[0]
      console.error(`${label}: failed${output ? `: ${output}` : ""}`)
      return false
    }
    const warning = (result.stderr || "").trim()
    if (warning) console.error(warning)
    return true
  }
}
