import { execFileSync } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { FleetConfig } from "./config.ts"

const TEMPLATES = dirname(fileURLToPath(import.meta.url))
// Bump when the installed runtime or sandbox preload changes; fleet.mjs and
// FLEET.md are copied from the source templates on every run.
const CACHE_VERSION = "runtime-v5"

const DEPENDENCIES = {
  mineflayer: "4.39.0",
  "mineflayer-pathfinder": "2.4.5",
  "mineflayer-collectblock": "1.6.0",
  "mineflayer-tool": "1.2.0",
  "mineflayer-pvp": "1.3.2",
} as const

export interface Sandbox {
  runDir: string
  workspace: string
  runtime: string
  transcripts: string
  tmp: string
  docs: string
  config: FleetConfig
}

function template(name: string): string {
  return readFileSync(join(TEMPLATES, "templates", name), "utf8")
}

function readmePath(runtimeDir: string, packageName: string): string {
  const base = join(runtimeDir, "node_modules", packageName)
  for (const name of ["README.md", "readme.md", "Readme.md"]) {
    const candidate = join(base, name)
    if (existsSync(candidate)) return candidate
  }
  return join(base, "README.md")
}

function cacheRoot(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache")
  return join(base, "minecraft-for-robots", CACHE_VERSION)
}

function installRuntime(cache: string): void {
  const packageJson = `${JSON.stringify(
    {
      name: "minecraft-for-robots-runtime",
      private: true,
      type: "module",
      dependencies: DEPENDENCIES,
    },
    null,
    2,
  )}\n`
  const stamp = join(cache, ".ready")
  if (existsSync(stamp) && existsSync(join(cache, "node_modules", "mineflayer", "index.js"))) {
    const existing = existsSync(join(cache, "package.json")) ? readFileSync(join(cache, "package.json"), "utf8") : ""
    if (existing.trim() === packageJson.trim()) return
  }

  chmodWritable(cache)
  rmSync(cache, { recursive: true, force: true })
  mkdirSync(cache, { recursive: true })
  writeFileSync(join(cache, "package.json"), packageJson)

  try {
    execFileSync(
      "pnpm",
      [
        "install",
        "--prod",
        "--ignore-scripts",
        "--node-linker=hoisted",
        "--config.package-import-method=copy",
        "--reporter=append-only",
      ],
      {
        cwd: cache,
        stdio: "pipe",
        env: { ...process.env, CI: "1" },
      },
    )
  } catch (error) {
    const stderr =
      error && typeof error === "object" && "stderr" in error ? String((error as { stderr?: Buffer }).stderr ?? "") : ""
    throw new Error(`could not install the bot runtime into ${cache}: ${stderr || String(error)}`)
  }

  writeFileSync(join(cache, "fleet.mjs"), template("fleet.mjs"))
  writeFileSync(join(cache, "sandbox.cjs"), template("sandbox.cjs"))
  const docs = join(cache, "docs")
  mkdirSync(docs, { recursive: true })
  writeFileSync(join(docs, "FLEET.md"), template("FLEET.md"))
  const readmes: Array<[string, string]> = [
    ["mineflayer", "mineflayer.md"],
    ["mineflayer-pathfinder", "pathfinder.md"],
    ["mineflayer-collectblock", "collectblock.md"],
    ["mineflayer-tool", "tool.md"],
    ["mineflayer-pvp", "pvp.md"],
  ]
  for (const [packageName, target] of readmes) {
    const source = readmePath(cache, packageName)
    if (existsSync(source)) writeFileSync(join(docs, target), readFileSync(source))
  }
  const mineflayer = join(cache, "node_modules", "mineflayer")
  if (existsSync(join(mineflayer, "docs"))) {
    cpSync(join(mineflayer, "docs"), join(docs, "mineflayer-docs"), { recursive: true })
  }
  if (existsSync(join(mineflayer, "examples"))) {
    cpSync(join(mineflayer, "examples"), join(docs, "mineflayer-examples"), { recursive: true })
  }
  writeFileSync(stamp, `${new Date().toISOString()}\n`)
}

function chmodReadOnly(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) chmodReadOnly(path)
    else chmodSync(path, 0o444)
  }
  chmodSync(dir, 0o555)
}

function chmodWritable(dir: string): void {
  try {
    chmodSync(dir, 0o755)
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) chmodWritable(path)
      else chmodSync(path, 0o644)
    }
  } catch {
    // The cache may not exist yet.
  }
}

export function prepareSandbox(runDir: string, config: FleetConfig): Sandbox {
  const runtime = cacheRoot()
  installRuntime(runtime)
  chmodReadOnly(runtime)

  const workspace = join(runDir, "workspace")
  const docs = join(workspace, "docs")
  mkdirSync(join(workspace, "scripts"), { recursive: true })
  mkdirSync(docs, { recursive: true })
  writeFileSync(
    join(workspace, "package.json"),
    `${JSON.stringify({ name: "fleet-workspace", private: true, type: "module" }, null, 2)}\n`,
  )
  writeFileSync(join(workspace, "fleet.mjs"), template("fleet.mjs"))
  cpSync(join(runtime, "docs"), docs, { recursive: true })
  chmodWritable(docs)
  writeFileSync(join(docs, "FLEET.md"), template("FLEET.md"))
  const mineflayerDocs = join(docs, "mineflayer-docs")
  if (existsSync(join(mineflayerDocs, "README.md"))) {
    writeFileSync(join(docs, "mineflayer.md"), readFileSync(join(mineflayerDocs, "README.md")))
  }
  if (existsSync(join(mineflayerDocs, "api.md"))) {
    writeFileSync(join(docs, "mineflayer-api.md"), readFileSync(join(mineflayerDocs, "api.md")))
  }
  if (existsSync(join(mineflayerDocs, "tutorial.md"))) {
    writeFileSync(join(docs, "mineflayer-tutorial.md"), readFileSync(join(mineflayerDocs, "tutorial.md")))
  }
  writeFileSync(
    join(workspace, "README.md"),
    `# Fleet workspace

Read \`docs/FLEET.md\` first. Write scripts here, run them with \`fleet_run_script\`, then read
\`fleet_read_transcript\`. \`node_modules\` is a read-only runtime; do not edit it.
`,
  )
  symlinkSync(join(runtime, "node_modules"), join(workspace, "node_modules"), "dir")

  const transcripts = join(runDir, "transcripts")
  const tmp = join(runDir, "tmp")
  mkdirSync(transcripts, { recursive: true })
  mkdirSync(tmp, { recursive: true })

  return { runDir, workspace, runtime, transcripts, tmp, docs, config }
}
