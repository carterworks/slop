/**
 * pnpm new:ad <id>   copies src/ads/_template to src/ads/<id> and regenerates
 * the registry. Then edit ad.tsx and ad.module.css there.
 */
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { codegen } from "./codegen.ts"

const id = process.argv[2] ?? ""
if (!/^[a-z][a-z0-9-]*$/.test(id)) {
  console.error("usage: pnpm new:ad <id>   (lowercase letters, digits and dashes)")
  process.exit(2)
}
const dest = join("src/ads", id)
if (existsSync(dest)) {
  console.error(`${dest} already exists`)
  process.exit(1)
}
cpSync("src/ads/_template", dest, { recursive: true })
for (const f of readdirSync(dest)) {
  const p = join(dest, f)
  writeFileSync(p, readFileSync(p, "utf8").replaceAll("_template", id))
}
codegen()
console.info(`created ${dest}. Now edit ad.tsx and ad.module.css there, then run pnpm test.`)
