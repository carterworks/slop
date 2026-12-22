/**
 * Every npm entry point the app imports at runtime, found by scanning src/.
 * Vite pre-bundles these at startup. Anything it discovers later (lazy chunks
 * like the FARMhand panel, the bot worker) triggers a re-bundle mid-session,
 * and the new bundle brings its own React: "Invalid hook call" and a blank app.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?(?:[^"']*?\sfrom\s+)?["']([^"']+)["']/g
const DYNAMIC = /import\(\s*["']([^"']+)["']\s*\)/g

const isBare = (spec: string) =>
  !spec.startsWith(".") && !spec.startsWith("/") && !spec.startsWith("node:")

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield path
  }
}

export function runtimeDeps(root = "src"): string[] {
  const deps = new Set<string>()
  for (const file of sourceFiles(root)) {
    const text = readFileSync(file, "utf8")
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[2] ?? ""
      if (!m[1] && isBare(spec) && !spec.endsWith(".css")) deps.add(spec)
    }
    for (const m of text.matchAll(DYNAMIC)) if (isBare(m[1] ?? "")) deps.add(m[1] ?? "")
  }
  return [...deps].toSorted()
}

if (import.meta.main) console.info(runtimeDeps().join("\n"))
