import { createSignal } from "solid-js"
import type { Command, CommandResult, Game, GameEvent, GameView, SaveData } from "@farm/sim"
import { GameLoop } from "../engine/loop.ts"
import { createFrameTasks } from "../engine/frame-tasks.ts"
import { createErrorReporter } from "../engine/errors.ts"
import { emitGameEvent } from "./events.ts"
import { createGame } from "./game-source.ts"
import { backupSave, backupText, clearSave, decodeSaveText, loadSave, writeSave } from "./persist.ts"
import { clearNotifications, pushNotification } from "./notifications.ts"
import { notify } from "./toasts.ts"

export type ActivityKind = "info" | "success" | "warn" | "error"

export interface ActivityItem {
  readonly id: number
  readonly text: string
  readonly kind: ActivityKind
  readonly tick: number
}

export const [view, setView] = createSignal<GameView | null>(null)
export const [ready, setReady] = createSignal(false)
export const [bootError, setBootError] = createSignal<string | null>(null)
export const [saveRecovery, setSaveRecovery] = createSignal<string | null>(null)
export const [simError, setSimError] = createSignal<string | null>(null)
export const [activity, setActivity] = createSignal<readonly ActivityItem[]>([])
export const [startedFresh, setStartedFresh] = createSignal(false)

let game: Game | null = null
let loop: GameLoop | null = null
let saveTimer: ReturnType<typeof setInterval> | null = null
let saveSoonTimer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> | null = null
let bootPromise: Promise<void> | null = null
let nextActivityId = 1
let resolveReady: () => void = () => {}
/** Bumped on every game swap; a save from an older game must never land in storage. */
let generation = 0
/** Set when the sim itself fails: the loop stays down so a rejecting advance is not retried. */
let fatal = false

const whenReady = new Promise<void>((resolve) => {
  resolveReady = resolve
})

const reportFrameError = createErrorReporter((error) => {
  console.error(error)
  notify("Rendering error", "error", error instanceof Error ? error.message : String(error))
})

const frameTasks = createFrameTasks(reportFrameError)

export function onFrame(task: (now: number) => void): () => void {
  return frameTasks.add(task)
}

export function currentGame(): Game | null {
  return game
}

export function requireGame(): Game {
  if (!game) throw new Error("Game is not ready yet")
  return game
}

function seed(): number {
  return (Math.random() * 0x7fffffff) | 0
}

function refreshView(): void {
  if (game) setView(game.view())
}

function pushActivity(text: string, kind: ActivityKind): void {
  const tick = game?.view().tick ?? 0
  setActivity((current) => [{ id: nextActivityId++, text, kind, tick }, ...current].slice(0, 30))
}

function deviceName(deviceId: string): string {
  return game?.view().devices.find((device) => device.id === deviceId)?.name ?? "Device"
}

function handleEvent(event: GameEvent): void {
  emitGameEvent(event)
  const tick = game?.view().tick ?? 0
  switch (event.type) {
    case "adPaid":
      pushActivity(`${deviceName(event.deviceId)} earned +$${event.amount.toFixed(2)}`, "success")
      break
    case "adRejected":
      pushActivity(`${deviceName(event.deviceId)}: invalid traffic (${event.reason})`, "warn")
      break
    case "gameOver":
      pushActivity(`${deviceName(event.deviceId)} scored ${event.score}`, "info")
      break
    case "accountSuspended":
      pushActivity(`${deviceName(event.deviceId)} suspended by PlayCash`, "error")
      pushNotification(
        {
          kind: "suspend",
          title: `${deviceName(event.deviceId)} was suspended`,
          detail: "PlayCash Trust & Safety has questions.",
        },
        tick,
      )
      break
    case "email":
      pushNotification(
        {
          kind: "email",
          title: `ZooMail · ${event.subject}`,
          target: { site: "zoomail", path: `inbox/${event.emailId}` },
        },
        tick,
      )
      break
    case "cashOutLanded":
      pushActivity(`Cash out landed: +$${event.amount.toFixed(2)}`, "success")
      pushNotification(
        { kind: "cash", title: "Cash out landed", detail: `+$${event.amount.toFixed(2)} in Neighborly Bank` },
        tick,
      )
      break
    case "botCrashed":
      pushActivity(`${deviceName(event.deviceId)} bot crashed: ${event.error}`, "error")
      notify("Bot crashed", "error", event.error)
      pushNotification({ kind: "error", title: "Bot crashed", detail: event.error }, tick)
      break
    case "purchase":
      pushActivity(`Purchased ${event.item} for $${event.cost.toFixed(2)}`, "info")
      pushNotification({ kind: "purchase", title: `Bought ${event.item}`, detail: `-$${event.cost.toFixed(2)}` }, tick)
      break
    case "milestone":
      pushActivity(event.title, "success")
      notify(event.title, "success")
      pushNotification({ kind: "milestone", title: event.title }, tick)
      break
    case "point":
      break
  }
}

function drainEvents(): void {
  if (!game) return
  for (const event of game.drainEvents()) handleEvent(event)
}

async function advance(ticks: number): Promise<void> {
  if (!game) return
  await game.advance(ticks)
  drainEvents()
}

function frame(now: number): void {
  frameTasks.run(now)
}

function onSimError(error: unknown): void {
  console.error(error)
  fatal = true
  loop?.stop()
  setSimError(error instanceof Error ? error.message : String(error))
  notify("Simulation stopped", "error", "Reload to continue from the last autosave.")
}

async function startGame(save: SaveData | null): Promise<void> {
  const next = await createGame(save ? { seed: seed(), save } : { seed: seed() })

  loop?.stop()
  await loop?.whenIdle()
  // Let an in-flight save finish before the old game is replaced, so it cannot write stale data
  // after the import/reset has already put a new farm in storage.
  if (saving) await saving.catch(() => {})
  if (saveSoonTimer) {
    clearTimeout(saveSoonTimer)
    saveSoonTimer = null
  }
  const previous = game
  game = next
  generation++
  fatal = false
  setSimError(null)
  setView(next.view())
  setActivity([])
  clearNotifications()
  loop = new GameLoop({ advance, refreshView, frame, onError: reportFrameError, onFatalError: onSimError })
  loop.start()
  if (saveTimer === null) saveTimer = setInterval(() => void saveNow(), 10_000)
  if (typeof window !== "undefined") window.farm = { game: next, ready: whenReady }
  if (previous) void previous.dispose().catch(() => {})
}

async function bootInternal(): Promise<void> {
  const loaded = loadSave()
  setStartedFresh(loaded.save === null)
  let recovered: string | null = loaded.corrupt ? (loaded.error ?? "The save could not be read.") : null
  if (loaded.corrupt) backupSave()
  try {
    await startGame(loaded.save)
  } catch (error) {
    backupSave()
    if (recovered === null) recovered = error instanceof Error ? error.message : String(error)
    try {
      await startGame(null)
    } catch (fallbackError) {
      setBootError(fallbackError instanceof Error ? fallbackError.message : String(fallbackError))
      return
    }
  }
  setBootError(null)
  if (recovered !== null) setSaveRecovery(`Your last save could not be read (${recovered}). A backup is kept.`)
}

export function boot(): Promise<void> {
  if (!bootPromise) {
    bootPromise = bootInternal()
      .catch((error: unknown) => {
        setBootError(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        setReady(true)
        resolveReady()
      })
  }
  return bootPromise
}

export function dismissSaveRecovery(): void {
  setSaveRecovery(null)
}

export function downloadSaveBackup(): void {
  const text = backupText()
  if (text === null) {
    notify("No backup available", "error")
    return
  }
  const blob = new Blob([text], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = "clickfarm-save-backup.json"
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function scheduleSaveSoon(): void {
  if (saveSoonTimer) clearTimeout(saveSoonTimer)
  saveSoonTimer = setTimeout(() => {
    saveSoonTimer = null
    void saveNow()
  }, 1200)
}

/** Stops the loop, waits for the tick in flight, runs `task`, then resumes the loop. */
async function settled<T>(task: (active: Game) => Promise<T>): Promise<T | null> {
  const active = game
  if (!active) return null
  const activeLoop = loop
  activeLoop?.stop()
  await activeLoop?.whenIdle()
  try {
    return await task(active)
  } finally {
    if (loop === activeLoop && !fatal) activeLoop?.start()
  }
}

export async function saveNow(): Promise<void> {
  const active = game
  if (!active) return
  if (saving) return saving
  const activeGeneration = generation
  saving = (async () => {
    try {
      const data = await settled((target) => target.save())
      // A load/reset may have swapped the game while the snapshot was being taken.
      if (data !== null && game === active && generation === activeGeneration) writeSave(data)
    } catch (error) {
      console.error("save failed", error)
    } finally {
      saving = null
    }
  })()
  return saving
}

export function dispatch(command: Command): CommandResult {
  if (!game) return { ok: false, error: "Game is not ready" }
  const result = game.dispatch(command)
  if (!result.ok) {
    notify(result.error, "error")
    return result
  }
  refreshView()
  if (command.type !== "input") scheduleSaveSoon()
  return result
}

export async function exportSaveText(): Promise<string> {
  await saveNow()
  const data = await settled((active) => active.save())
  return data === null ? "{}" : JSON.stringify(data, null, 2)
}

export async function importSave(text: string): Promise<void> {
  const decoded = decodeSaveText(text)
  if (!decoded.save) {
    notify("Import failed", "error", decoded.error ?? "That file is not a Click Farm save.")
    return
  }
  try {
    await startGame(decoded.save)
    // Persist right away: a reload in the next ten seconds must not restore the old farm.
    await saveNow()
    notify("Farm imported", "success")
  } catch (error) {
    notify("Import failed", "error", error instanceof Error ? error.message : String(error))
  }
}

export async function resetFarm(): Promise<void> {
  try {
    clearSave()
    await startGame(null)
    setStartedFresh(true)
    await saveNow()
    notify("Farm reset", "success", "A fresh identity, same bad ideas.")
  } catch (error) {
    notify("Reset failed", "error", error instanceof Error ? error.message : String(error))
  }
}

export function installSaveOnHide(): () => void {
  const onHidden = () => {
    if (document.visibilityState === "hidden") void saveNow()
  }
  document.addEventListener("visibilitychange", onHidden)
  return () => document.removeEventListener("visibilitychange", onHidden)
}
