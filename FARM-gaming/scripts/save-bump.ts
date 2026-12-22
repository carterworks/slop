/**
 * pnpm save:bump   starts a save-format change: bumps SAVE_VERSION and adds a
 * migration stub that fails until it's written. Then write the migration and
 * run pnpm save:freeze. See src/world/save/AGENTS.md.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { SAVE_VERSION } from "../src/world/types.ts"

// Both scripts change committed files, so a stray "--help" must not run them.
if (process.argv.length > 2) {
  console.error("usage: pnpm save:bump   (takes no arguments; see src/world/save/AGENTS.md)")
  process.exit(2)
}

const from = SAVE_VERSION
const to = from + 1

const typesFile = "src/world/types.ts"
const types = readFileSync(typesFile, "utf8")
const versionLine = `export const SAVE_VERSION = ${from}`
if (!types.includes(versionLine)) throw new Error(`${versionLine} not found in ${typesFile}`)
writeFileSync(typesFile, types.replace(versionLine, `export const SAVE_VERSION = ${to}`))

const migrationsFile = "src/world/save/migrations.ts"
const migrations = readFileSync(migrationsFile, "utf8")
const marker = "  // pnpm save:bump adds the next migration above this line."
if (!migrations.includes(marker)) throw new Error(`marker not found in ${migrationsFile}`)
const stub = `  /** v${from} -> v${to}: TODO describe the change. Input looks like fixtures/v${from}.json. */
  ${from}: (save) => {
    throw new Error("TODO: write the v${from} -> v${to} migration")
  },
`
writeFileSync(migrationsFile, migrations.replace(marker, `${stub}${marker}`))

console.info(`SAVE_VERSION is now ${to}.
Next:
  1. write the v${from} -> v${to} migration in ${migrationsFile}
  2. pnpm save:freeze
  3. pnpm test`)
