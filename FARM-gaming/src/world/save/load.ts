import { initialBrowser } from "../../browser/state.ts"
import { emptyUpgrades, type UpgradeId } from "../../farm/catalog.ts"
import { GAME_IDS, isGameId } from "../../games/registry.ts"
import { MAIL_TEMPLATES } from "../../story/mails.ts"
import { defaultAdmin, SAVE_VERSION, type Farm, type Profile, type World } from "../types.ts"
import { migrate, type SaveJson } from "./migrations.ts"

export const emptyWorld = (): World => ({
  version: SAVE_VERSION,
  seq: 0,
  profile: null,
  browser: initialBrowser(),
})

export type Loaded =
  | { readonly kind: "fresh"; readonly world: World }
  | { readonly kind: "loaded"; readonly world: World }
  /** Unreadable, from a newer game, or a migration failed. The caller should keep a backup. */
  | { readonly kind: "rejected"; readonly world: World; readonly reason: string }

/** A stored save, as parsed JSON, into the current World: migrate, validate, reconcile. */
export function loadSave(raw: unknown): Loaded {
  const fresh = emptyWorld()
  if (raw === null || raw === undefined) return { kind: "fresh", world: fresh }
  const reject = (reason: string): Loaded => ({ kind: "rejected", world: fresh, reason })
  if (!isObject(raw)) return reject("not a save object")
  if (typeof raw["version"] !== "number") return reject("save has no version")

  const migrated = migrate(raw as SaveJson, SAVE_VERSION)
  if (!migrated.ok) return reject(migrated.reason)
  const w = migrated.save

  const profile = w["profile"] ?? null
  if (profile !== null && !isProfile(profile)) return reject("profile is damaged")
  // The browser is only tabs; a damaged one isn't worth losing an account over.
  const browser = isBrowserState(w["browser"])
    ? { ...w["browser"], panel: "none" as const }
    : fresh.browser
  let reconciled: Profile | null
  try {
    reconciled = profile && reconcile(profile)
  } catch {
    // isProfile checks the top level only; a hand-edited save can still be broken deeper down.
    return reject("profile is damaged")
  }
  return {
    kind: "loaded",
    world: {
      ...fresh,
      seq: typeof w["seq"] === "number" ? w["seq"] : 0,
      browser,
      profile: reconciled,
    },
  }
}

/**
 * Content comes and goes between releases without changing the save format:
 * game and ad folders get deleted, upgrades and admin switches get added,
 * mail templates get retired. Bring the save in line with today's registries.
 * Changing the save's own fields is a migration, never a default here.
 */
function reconcile(p: Profile): Profile {
  return {
    ...p,
    admin: { ...defaultAdmin(), ...p.admin },
    mail: p.mail.filter(knownMail),
    story: { ...p.story, queue: p.story.queue.filter(knownMail) },
    bux: p.bux && {
      ...p.bux,
      best: Object.fromEntries(Object.entries(p.bux.best).filter(([g]) => isGameId(g))),
    },
    farm: p.farm && reconcileFarm(p.farm),
  }
}

function reconcileFarm(farm: Farm): Farm {
  return {
    ...farm,
    upgrades: Object.fromEntries(
      Object.entries(emptyUpgrades()).map(([k, zero]) => [
        k,
        farm.upgrades[k as UpgradeId] ?? zero,
      ]),
    ) as Farm["upgrades"],
    slots: farm.slots.map((s) =>
      isGameId(s.game) ? s : { game: GAME_IDS[0] ?? s.game, enabled: false },
    ),
    programs: Object.fromEntries(
      Object.entries(farm.programs).filter(([g, p]) => isGameId(g) && isProgram(p)),
    ),
  }
}

const knownMail = (m: { readonly template: string }) => m.template in MAIL_TEMPLATES

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null

function isBrowserState(v: unknown): v is World["browser"] {
  if (!isObject(v) || !Array.isArray(v["tabs"]) || v["tabs"].length === 0) return false
  return v["tabs"].every(
    (t: unknown) =>
      isObject(t) &&
      typeof t["id"] === "number" &&
      Array.isArray(t["history"]) &&
      t["history"].length > 0,
  )
}

function isProfile(v: unknown): v is Profile {
  return (
    isObject(v) &&
    isObject(v["user"]) &&
    isObject(v["bank"]) &&
    Array.isArray(v["mail"]) &&
    isObject(v["story"]) &&
    Array.isArray(v["story"]["queue"]) &&
    typeof v["signedIn"] === "boolean" &&
    (v["bux"] === null || isObject(v["bux"])) &&
    (v["farm"] === null || (isObject(v["farm"]) && Array.isArray(v["farm"]["slots"])))
  )
}

const isBlockUse = (v: unknown) =>
  isObject(v) &&
  typeof v["block"] === "string" &&
  isObject(v["params"]) &&
  Object.values(v["params"]).every((x) => typeof x === "string")

/** Rules a past version saved; anything malformed falls back to the game's starter. */
const isProgram = (v: unknown) =>
  Array.isArray(v) && v.every((r) => isObject(r) && isBlockUse(r["when"]) && isBlockUse(r["do"]))
