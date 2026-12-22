/**
 * Every save format the game has ever written, and how to get from each one
 * to the next. A player's save runs through every step from its version to
 * SAVE_VERSION. See ./AGENTS.md before adding one (`pnpm save:bump`).
 */

/** A save as stored: plain JSON. Migrations work on this, never on the live types. */
export type SaveJson = { readonly version: number; readonly [key: string]: unknown }

/**
 * Turns a save of version N into version N+1. Pure, JSON in and JSON out,
 * written against the shape of the frozen fixtures/vN.json, because the live
 * types only describe the newest version. The runner stamps the new version.
 */
export type Migration = (save: SaveJson) => Record<string, unknown>

/** Keyed by the version each migration upgrades FROM. */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  /**
   * v1 -> v2: the bot API became game.view() / act(verb, arg) / wait(ms), with shared view
   * fields and ms-prefixed durations. The JSON shape is unchanged; saved scripts are rewritten.
   */
  1: (save) => {
    const profile = save["profile"]
    if (!isObject(profile) || !isObject(profile["farm"])) return save
    const farm = profile["farm"]
    const scripts = isObject(farm["scripts"]) ? farm["scripts"] : {}
    const rewritten = Object.fromEntries(
      Object.entries(scripts).map(([game, code]) => [
        game,
        typeof code === "string" ? rewriteScriptV2(code) : code,
      ]),
    )
    return { ...save, profile: { ...profile, farm: { ...farm, scripts: rewritten } } }
  },
  /**
   * v2 -> v3: bots are programmed with block rules instead of JavaScript. farm.scripts becomes
   * farm.programs; a script can't be turned into rules, so every game starts from its starter.
   */
  2: (save) => {
    const profile = save["profile"]
    if (!isObject(profile) || !isObject(profile["farm"])) return save
    const { scripts: _scripts, ...farm } = profile["farm"]
    return { ...save, profile: { ...profile, farm: { ...farm, programs: {} } } }
  },
  // pnpm save:bump adds the next migration above this line.
}

export type Migrated =
  | { readonly ok: true; readonly save: SaveJson }
  | { readonly ok: false; readonly reason: string }

export function migrate(
  save: SaveJson,
  target: number,
  chain: Readonly<Record<number, Migration>> = MIGRATIONS,
): Migrated {
  if (!Number.isInteger(save.version) || save.version < 1)
    return { ok: false, reason: `unknown save version ${String(save.version)}` }
  if (save.version > target)
    return { ok: false, reason: `save is from a newer game (v${save.version} > v${target})` }
  let current = save
  for (let v = save.version; v < target; v++) {
    const step = chain[v]
    if (!step) return { ok: false, reason: `no migration from v${v}` }
    try {
      current = { ...step(current), version: v + 1 }
    } catch (e) {
      return {
        ok: false,
        reason: `migration from v${v} failed: ${e instanceof Error ? e.message : String(e)}`,
      }
    }
  }
  return { ok: true, save: current }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/**
 * A v1 bot script in the v2 API. Plain text rewrites of distinctive tokens, so a script keeps
 * working without being parsed; an act() whose object it can't read is left for its error
 * message to explain.
 */
export function rewriteScriptV2(code: string): string {
  return code
    .replaceAll("game.over()", "game.view().over")
    .replaceAll("game.score()", "game.view().score")
    .replaceAll("game.timeLeft()", "game.view().msLeft")
    .replaceAll("game.lag()", "game.view().lag")
    .replace(/game\.act\(\{\s*trash\s*:\s*true\s*\}\)/g, 'game.act("trash")')
    .replace(/game\.act\(\{\s*(\w+)\s*:\s*([^{}]+?)\s*\}\)/g, 'game.act("$1", $2)')
    .replace(/\btimeLeft\b/g, "msLeft")
    .replace(/\bexpiresIn\b/g, "msLeft")
    .replace(/\bnextInMs\b/g, "msToNext")
    .replace(/\bnextFileIn\b/g, "msToNext")
    .replace(/\.burning\b/g, ".msBurning")
}
