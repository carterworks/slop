/**
 * The structural fingerprint of a save: one `path: type` line per field,
 * merged over array elements. Two saves with the same fingerprint can be
 * loaded by the same code, so a changed fingerprint means a migration is due.
 */

/**
 * Objects keyed by content ids (games, upgrades, story flags, admin switches).
 * Adding a game or upgrade changes their keys but not the save format; the
 * loader reconciles them with the registries instead (load.ts).
 */
const KEYED_BY_CONTENT = new Set([
  "profile.bux.best",
  "profile.farm.upgrades",
  "profile.farm.programs",
  "profile.story.flags",
  "profile.admin",
])

/**
 * Contents that belong to someone else: mail params to their templates, bot rules to each
 * game's blocks (load.ts checks a program's structure and drops malformed ones).
 */
const OPAQUE = new Set([
  "profile.mail[].params",
  "profile.story.queue[].params",
  "profile.farm.programs",
])

export function shapeOf(save: unknown): ReadonlySet<string> {
  const out = new Set<string>()
  walk(save, "", out)
  return out
}

function walk(v: unknown, path: string, out: Set<string>) {
  const at = path || "(root)"
  if (OPAQUE.has(path)) {
    out.add(`${at}: map`)
    return
  }
  if (v === null) {
    out.add(`${at}: null`)
  } else if (Array.isArray(v)) {
    out.add(`${at}: array`)
    for (const item of v) walk(item, `${path}[]`, out)
  } else if (typeof v === "object") {
    out.add(`${at}: object`)
    const keyed = KEYED_BY_CONTENT.has(path)
    for (const [k, child] of Object.entries(v)) {
      walk(child, keyed ? `${path}{}` : path ? `${path}.${k}` : k, out)
    }
  } else {
    out.add(`${at}: ${typeof v}`)
  }
}

/** "" when equal, else the lines only in `expected` (-) and only in `actual` (+). */
export function shapeDiff(expected: ReadonlySet<string>, actual: ReadonlySet<string>): string {
  const lines = [
    ...[...expected].filter((l) => !actual.has(l)).map((l) => `  - ${l}`),
    ...[...actual].filter((l) => !expected.has(l)).map((l) => `  + ${l}`),
  ]
  return lines.toSorted((a, b) => a.slice(4).localeCompare(b.slice(4))).join("\n")
}
