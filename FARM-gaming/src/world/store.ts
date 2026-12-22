import { Result } from "effect"
import { deliverDue, direct } from "../story/director.ts"
import {
  applyCommand,
  type Applied,
  type Command,
  type ResultOf,
  type WorldEvent,
} from "./commands.ts"
import { InvalidSignup, UnknownAccount, type DomainError } from "./errors.ts"
import { emptyWorld, loadSave, type Loaded } from "./save/load.ts"
import type { Millis, World } from "./types.ts"

/** Command, then story reactions, then due mail. Pure. */
export function step(world: World, cmd: Command, now: Millis): Result.Result<Applied, DomainError> {
  return Result.map(applyCommand(world, cmd, now), (applied) => {
    const profile = applied.world.profile
    if (!profile) return applied
    const { profile: delivered } = deliverDue(direct(profile, applied.events, now), now)
    // Diffed rather than collected: the director also delivers some mail immediately.
    const had = new Set(profile.mail.map((m) => m.id))
    const events: WorldEvent[] = [
      ...applied.events,
      ...delivered.mail
        .filter((mail) => !had.has(mail.id))
        .map((mail) => ({ type: "mailArrived" as const, mail })),
    ]
    const changed = delivered !== profile
    return {
      world: changed
        ? { ...applied.world, profile: delivered, seq: applied.world.seq + 1 }
        : applied.world,
      events,
      result: applied.result,
    }
  })
}

export interface Persistence {
  load(): unknown
  save(world: World): void
  clear(): void
  /** The other accounts' saves on this computer (see `Shelf`). */
  loadShelf(): unknown
  saveShelf(shelf: Shelf): void
  /** Keep a copy of the stored save before it's replaced, because it couldn't be loaded. */
  backup(reason: string): void
}

/** Stable across versions: the version lives inside the save (see ./save/). */
export const SAVE_KEY = "farm-gaming:save:v1"
export const SHELF_KEY = "farm-gaming:accounts:v1"

/**
 * A save holds one Omnivore Account. The other accounts on this computer wait
 * here as whole saves, signed out, keyed by username. Each goes back through
 * loadSave when switched to, so shelved saves migrate like any other.
 */
export type Shelf = Readonly<
  Record<string, { readonly displayName: string; readonly save: unknown }>
>

export type AccountSummary = {
  readonly username: string
  readonly displayName: string
  /** The account this save is: signed in or not. */
  readonly current: boolean
  readonly signedIn: boolean
}

const readShelf = (raw: unknown): Shelf => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([, v]) => typeof v === "object" && v !== null && typeof v.displayName === "string",
    ),
  ) as Shelf
}
export const REJECTED_SAVE_KEY = "farm-gaming:save:rejected"

export const localPersistence = (storage: Storage = globalThis.localStorage): Persistence => ({
  load() {
    const raw = storage.getItem(SAVE_KEY)
    if (!raw) return null
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  },
  save: (world) => storage.setItem(SAVE_KEY, JSON.stringify(world)),
  clear: () => storage.removeItem(SAVE_KEY),
  loadShelf() {
    try {
      return JSON.parse(storage.getItem(SHELF_KEY) ?? "null")
    } catch {
      return null
    }
  },
  saveShelf: (shelf) => storage.setItem(SHELF_KEY, JSON.stringify(shelf)),
  backup(reason) {
    const raw = storage.getItem(SAVE_KEY)
    if (raw !== null) storage.setItem(REJECTED_SAVE_KEY, JSON.stringify({ reason, raw }))
  },
})

export const memoryPersistence = (
  initial: unknown = null,
): Persistence & { saved: () => unknown; backups: () => readonly string[] } => {
  let value = initial
  let shelf: unknown = null
  const backups: string[] = []
  return {
    load: () => value,
    loadShelf: () => shelf,
    saveShelf: (s) => {
      shelf = structuredClone(s)
    },
    save: (w) => {
      value = structuredClone(w)
    },
    clear: () => {
      value = null
    },
    saved: () => value,
    backup: (reason) => {
      backups.push(reason)
    },
    backups: () => backups,
  }
}

export type WorldListener = (world: World, events: readonly WorldEvent[]) => void

export interface WorldStore {
  getState(): World
  subscribe(listener: WorldListener): () => void
  dispatch<C extends Command>(cmd: C): Result.Result<ResultOf<C>, DomainError>
  reset(): void
  /** Write any pending debounced save now (page hide, tests). */
  flush(): void
  /**
   * Replace the whole world with a stored save, through the same migrate and
   * validate path as page load (debug panel scenarios and save import).
   */
  load(raw: unknown): Loaded
  /** Move the game clock forward, as if the player waited (debug panel). */
  skipTime(ms: number): void
  /** The game clock, including skipped time. */
  now(): Millis
  /** Every Omnivore Account on this computer, this save's first. */
  accounts(): readonly AccountSummary[]
  /** Shelve this account (signed out) and load another one's save, also signed out. */
  switchAccount(username: string): Result.Result<void, DomainError>
  /** Shelve this account (signed out) and start a fresh save for a new sign-up. */
  newAccount(): void
}

export function createWorldStore(options: {
  persistence: Persistence
  now?: () => Millis
  saveDelayMs?: number
}): WorldStore {
  const clock = options.now ?? Date.now
  let skew = 0
  const now = () => clock() + skew
  const loaded = loadSave(options.persistence.load())
  if (loaded.kind === "rejected") {
    console.warn(
      `Save could not be loaded (${loaded.reason}); starting fresh and keeping a backup.`,
    )
    options.persistence.backup(loaded.reason)
  }
  let world = loaded.world
  let shelf = readShelf(options.persistence.loadShelf())
  const listeners = new Set<WorldListener>()
  let saveTimer: ReturnType<typeof setTimeout> | null = null

  const scheduleSave = () => {
    if (options.saveDelayMs === 0) return options.persistence.save(world)
    if (saveTimer) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      options.persistence.save(world)
    }, options.saveDelayMs ?? 400)
  }

  const replace = (next: World) => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    world = next
    options.persistence.save(world)
    for (const l of listeners) l(world, [])
  }

  /** This save, signed out, ready to sit on the shelf; null if it has no account yet. */
  const shelved = () => {
    const signedOut = step(world, { type: "signOut" }, now())
    const w = Result.isSuccess(signedOut) ? signedOut.success.world : world
    if (!w.profile) return null
    const { username, displayName } = w.profile.user
    return { username, entry: { displayName, save: w } }
  }

  const putShelf = (next: Shelf) => {
    shelf = next
    options.persistence.saveShelf(shelf)
  }

  return {
    getState: () => world,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispatch(cmd) {
      if (cmd.type === "signUp" && Object.hasOwn(shelf, cmd.username.trim().toLowerCase())) {
        return Result.fail(
          new InvalidSignup({
            field: "username",
            message: "That Omnivore ID is already taken. Popular choice!",
          }),
        )
      }
      const r = step(world, cmd, now())
      if (Result.isSuccess(r)) {
        const { world: next, events, result } = r.success
        if (next !== world) {
          world = next
          scheduleSave()
          for (const l of listeners) l(world, events)
        }
        // The reducer types results as unknown internally; CommandResults is the contract.
        return Result.succeed(result as never)
      }
      return Result.fail(r.failure)
    },
    flush() {
      if (!saveTimer) return
      clearTimeout(saveTimer)
      saveTimer = null
      options.persistence.save(world)
    },
    load(raw) {
      const next = loadSave(raw)
      if (next.kind === "rejected") return next
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      world = next.world
      options.persistence.save(world)
      for (const l of listeners) l(world, [])
      return next
    },
    now,
    skipTime(ms) {
      skew += Math.max(0, ms)
      this.dispatch({ type: "tick" })
    },
    accounts() {
      const p = world.profile
      const here: AccountSummary[] = p
        ? [
            {
              username: p.user.username,
              displayName: p.user.displayName,
              current: true,
              signedIn: p.signedIn,
            },
          ]
        : []
      const others = Object.entries(shelf).map(([username, a]) => ({
        username,
        displayName: a.displayName,
        current: false,
        signedIn: false,
      }))
      return [...here, ...others]
    },
    switchAccount(username) {
      const target = shelf[username]
      if (!target) return Result.fail(new UnknownAccount({ username }))
      const next = loadSave(target.save)
      if (next.kind === "rejected") return Result.fail(new UnknownAccount({ username }))
      const mine = shelved()
      const { [username]: _taken, ...rest } = shelf
      putShelf(mine ? { [mine.username]: mine.entry, ...rest } : rest)
      // The browser belongs to the computer, not the account.
      replace({ ...next.world, browser: world.browser })
      return Result.void
    },
    newAccount() {
      const mine = shelved()
      if (mine) putShelf({ [mine.username]: mine.entry, ...shelf })
      replace({ ...emptyWorld(), browser: world.browser })
    },
    reset() {
      skew = 0
      putShelf({})
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      options.persistence.clear()
      world = emptyWorld()
      for (const l of listeners) l(world, [])
    },
  }
}

export { emptyWorld }
