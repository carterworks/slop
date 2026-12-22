#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises"
import * as path from "node:path"
import { performance } from "node:perf_hooks"
import { pathToFileURL } from "node:url"
import { createGame } from "@farm/sim"
import type { Command as GameCommand, Game, SaveData } from "@farm/sim"
import { decodeCommand, decodeSave } from "@farm/sim/schema"
import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Command as Cli, Flag } from "effect/cli"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Cause from "effect/Cause"
import * as Option from "effect/Option"
import { formatSummary, summarize, toJson, type RunSummary } from "./summary.ts"

class CliFailure extends Data.TaggedError("CliFailure")<{ readonly message: string }> {}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const attempt = <A>(what: string, thunk: () => Promise<A>): Effect.Effect<A, CliFailure> =>
  Effect.tryPromise({ try: thunk, catch: (error) => new CliFailure({ message: `${what}: ${message(error)}` }) })

const readText = (file: string): Effect.Effect<string, CliFailure> =>
  attempt(`read ${file}`, () => readFile(file, "utf8"))

const parseJson = (text: string, file: string): Effect.Effect<unknown, CliFailure> =>
  Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: () => new CliFailure({ message: `${file}: not valid JSON` }),
  })

const loadSave = (file: string): Effect.Effect<SaveData, CliFailure> =>
  Effect.gen(function* () {
    const raw = yield* parseJson(yield* readText(file), file)
    const decoded = decodeSave(raw)
    if (!decoded.ok) return yield* new CliFailure({ message: `${file}: ${decoded.error}` })
    return decoded.save
  })

interface ReplayCommand {
  readonly tick: number
  readonly command: GameCommand
  readonly index: number
}

const readCommands = (file: string): Effect.Effect<readonly ReplayCommand[], CliFailure> =>
  Effect.gen(function* () {
    const text = yield* readText(file)
    const commands: ReplayCommand[] = []
    const lines = text.split("\n")
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]?.trim()
      if (!line) continue
      const raw = yield* parseJson(line, `${file}:${index + 1}`)
      if (typeof raw !== "object" || raw === null) {
        return yield* new CliFailure({ message: `${file}:${index + 1}: expected { "tick": n, "command": {...} }` })
      }
      const tick = (raw as { tick?: unknown }).tick
      if (typeof tick !== "number" || !Number.isInteger(tick) || tick < 0) {
        return yield* new CliFailure({ message: `${file}:${index + 1}: tick must be a non-negative integer` })
      }
      const decoded = decodeCommand((raw as { command?: unknown }).command)
      if (!decoded.ok) return yield* new CliFailure({ message: `${file}:${index + 1}: ${decoded.error}` })
      commands.push({ tick, command: decoded.command, index })
    }
    return commands
  })

const checkMinutes = (minutes: number): Effect.Effect<number, CliFailure> =>
  Number.isFinite(minutes) && minutes > 0
    ? Effect.succeed(minutes)
    : Effect.fail(new CliFailure({ message: "--minutes must be a positive number" }))

const withGame = <A, E>(
  options: { readonly seed: number; readonly save?: SaveData },
  use: (game: Game) => Effect.Effect<A, E>,
): Effect.Effect<A, E | CliFailure> =>
  Effect.acquireUseRelease(
    attempt("create game", () => createGame(options)),
    use,
    (game) => Effect.promise(() => game.dispose()).pipe(Effect.catchCause(() => Effect.void)),
  )

const advance = (game: Game, ticks: number): Effect.Effect<void, CliFailure> =>
  ticks <= 0 ? Effect.void : attempt(`advance ${ticks} ticks`, () => game.advance(ticks))

const output = (summary: RunSummary, json: boolean) => {
  console.log(json ? toJson(summary) : formatSummary(summary))
}

interface StrategyContext {
  readonly minutes: number
  readonly log: (line: string) => void
}

const loadStrategy = async (file: string, game: Game, ctx: StrategyContext): Promise<void> => {
  const module = (await import(pathToFileURL(path.resolve(file)).href)) as { default?: unknown }
  if (typeof module.default !== "function") {
    throw new Error(`${file} must default-export (game, ctx) => Promise<void>`)
  }
  await (module.default as (game: Game, ctx: StrategyContext) => Promise<void>)(game, ctx)
}

const runCommand = Cli.make(
  "run",
  {
    strategy: Flag.String("strategy").pipe(Flag.withDescription("Strategy module (.ts/.mjs) with a default export")),
    seed: Flag.Int("seed").pipe(Flag.withDefault(1), Flag.withDescription("Simulation seed")),
    minutes: Flag.Finite("minutes").pipe(Flag.withDefault(30), Flag.withDescription("Game minutes to run")),
    saveOut: Flag.optional(Flag.String("save-out")).pipe(Flag.withDescription("Write the final save as JSON")),
    load: Flag.optional(Flag.String("load")).pipe(Flag.withDescription("Start from a save produced by --save-out")),
    json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Print the summary as JSON")),
  },
  (config) =>
    Effect.gen(function* () {
      const minutes = yield* checkMinutes(config.minutes)
      const saveFile = Option.getOrUndefined(config.load)
      const save = saveFile ? yield* loadSave(saveFile) : undefined
      const saveOut = Option.getOrUndefined(config.saveOut)
      const summary = yield* withGame({ seed: config.seed, save }, (game) =>
        Effect.gen(function* () {
          const tick0 = game.view().tick
          const started = performance.now()
          yield* attempt(`strategy ${config.strategy}`, () =>
            loadStrategy(config.strategy, game, {
              minutes,
              log: (line) => process.stderr.write(`${line}\n`),
            }),
          )
          const wallMs = performance.now() - started
          const view = game.view()
          if (saveOut) {
            const saved = yield* attempt("save game", () => game.save())
            yield* attempt(`write ${saveOut}`, () => writeFile(path.resolve(saveOut), JSON.stringify(saved, null, 2)))
          }
          return summarize(view, { wallMs, ticks: view.tick - tick0 })
        }),
      )
      output(summary, config.json)
    }),
).pipe(Cli.withDescription("Run a headless strategy against a real bot runtime"))

const simCommand = Cli.make(
  "sim",
  {
    seed: Flag.Int("seed").pipe(Flag.withDefault(1), Flag.withDescription("Simulation seed")),
    minutes: Flag.Finite("minutes").pipe(Flag.withDefault(10), Flag.withDescription("Game minutes to replay")),
    commands: Flag.optional(Flag.String("commands")).pipe(
      Flag.withDescription('JSONL log of { "tick": n, "command": {...} } lines'),
    ),
    json: Flag.Boolean("json").pipe(Flag.withDefault(false), Flag.withDescription("Print the summary as JSON")),
  },
  (config) =>
    Effect.gen(function* () {
      const minutes = yield* checkMinutes(config.minutes)
      const totalTicks = Math.round(minutes * 3600)
      const commandsFile = Option.getOrUndefined(config.commands)
      const replay = commandsFile ? yield* readCommands(commandsFile) : []
      const ordered = replay.toSorted((a, b) => a.tick - b.tick || a.index - b.index)
      for (const entry of ordered) {
        if (entry.tick > totalTicks) {
          return yield* new CliFailure({
            message: `command at tick ${entry.tick} is past the ${totalTicks}-tick run`,
          })
        }
      }
      const summary = yield* withGame({ seed: config.seed }, (game) =>
        Effect.gen(function* () {
          const started = performance.now()
          let at = 0
          for (const entry of ordered) {
            yield* advance(game, entry.tick - at)
            at = entry.tick
            const result = game.dispatch(entry.command)
            if (!result.ok) process.stderr.write(`tick ${entry.tick}: ${result.error}\n`)
          }
          yield* advance(game, totalTicks - at)
          return summarize(game.view(), { wallMs: performance.now() - started, ticks: totalTicks })
        }),
      )
      output(summary, config.json)
    }),
).pipe(Cli.withDescription("Replay a JSONL command log deterministically and print a summary"))

const app = Cli.make("farm").pipe(
  Cli.withDescription("Click Farm — headless runner"),
  Cli.withSubcommands([runCommand, simCommand]),
)

NodeRuntime.runMain(
  Cli.run(app, { version: "0.1.0" }).pipe(
    // stdout is reserved for --json output; diagnostics belong on stderr.
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.sync(() => {
            process.stderr.write(`${message(Cause.squash(cause))}\n`)
            process.exitCode = 1
          }),
    ),
    Effect.provide(NodeServices.layer),
  ),
)
