/**
 * pnpm new:game <id>   copies src/games/_template to src/games/<id> and
 * regenerates the registry. Then edit the three files in the new folder.
 */
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { codegen } from "./codegen.ts"

const id = process.argv[2] ?? ""
if (!/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error(
    "usage: pnpm new:game <id>   (lowercase letters, digits and dashes; it becomes the URL)",
  )
  process.exit(2)
}
const dest = join("src/games", id)
if (existsSync(dest)) {
  console.error(`${dest} already exists`)
  process.exit(1)
}
cpSync("src/games/_template", dest, { recursive: true })
for (const f of readdirSync(dest)) {
  const p = join(dest, f)
  writeFileSync(p, readFileSync(p, "utf8").replaceAll("_template", id))
}
codegen()
console.info(`created ${dest}. Now edit model.ts, game.ts and ui.tsx there, then run pnpm test.`)
