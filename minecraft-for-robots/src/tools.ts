import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, resolve, sep } from "node:path"
import type { RunManager } from "./runs.ts"
import type { Sandbox } from "./runtime.ts"

export interface FleetTool {
  name: string
  description: string
  input: Record<string, unknown>
  run: (input: Record<string, unknown>) => Promise<unknown> | unknown
}

const str = (description?: string) => ({ type: "string", ...(description ? { description } : {}) })
const int = (description: string, min?: number, max?: number) => ({
  type: "integer",
  description,
  ...(min === undefined ? {} : { minimum: min }),
  ...(max === undefined ? {} : { maximum: max }),
})
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})

function text(input: Record<string, unknown>, key: string): string {
  const value = input[key]
  if (typeof value !== "string" || value.length === 0) throw new Error(`"${key}" must be a non-empty string`)
  return value
}

function number(input: Record<string, unknown>, key: string, fallback: number): number {
  const value = input[key]
  if (typeof value === "number" && Number.isFinite(value)) return value
  return fallback
}

function inside(root: string, path: string): string {
  const resolved = resolve(root, path)
  if (resolved !== root && !resolved.startsWith(`${root}${sep}`)) {
    throw new Error(`path escapes the workspace: ${path}`)
  }
  return resolved
}

function realInside(root: string, path: string): string {
  const resolved = inside(root, path)
  if (!existsSync(resolved)) throw new Error(`not found in workspace: ${path}`)
  const real = realpathSync(resolved)
  if (real !== root && !real.startsWith(`${root}${sep}`)) {
    throw new Error(`path resolves outside the workspace: ${path}`)
  }
  return real
}

const MAX_READ = 256 * 1024
const MAX_WRITE = 1024 * 1024

export function fleetTools(sandbox: Sandbox, runs: RunManager): FleetTool[] {
  return [
    {
      name: "read_file",
      description:
        "Read a UTF-8 text file from the workspace. Paths are relative to workspace and cannot escape it. " +
        "Returns numbered lines, totalLines, nextOffset and a truncated flag. Use offset to page through large files.",
      input: obj(
        {
          path: str("Workspace-relative file path, e.g. fleet.mjs or docs/FLEET.md"),
          offset: int("First line, 1-based; default 1", 1),
          limit: int("Max lines, default 200, max 1000", 1, 1000),
        },
        ["path"],
      ),
      run: (input) => {
        const target = realInside(sandbox.workspace, text(input, "path"))
        const size = statSync(target).size
        const length = Math.min(size, MAX_READ)
        const buffer = Buffer.alloc(length)
        const fd = openSync(target, "r")
        try {
          readSync(fd, buffer, 0, length, 0)
        } finally {
          closeSync(fd)
        }
        const raw = buffer.toString("utf8")
        const lines = raw.split("\n")
        const offset = Math.max(1, Math.floor(number(input, "offset", 1)))
        const limit = Math.max(1, Math.min(1000, Math.floor(number(input, "limit", 200))))
        const start = offset - 1
        const selected = lines.slice(start, start + limit)
        return {
          path: text(input, "path"),
          offset,
          lines: selected.map((line, index) => ({ n: offset + index, text: line })),
          totalLines: lines.length,
          nextOffset: start + selected.length < lines.length ? offset + selected.length : null,
          truncated: size > MAX_READ,
        }
      },
    },
    {
      name: "write_file",
      description:
        "Create or overwrite a UTF-8 text file in the workspace. Missing parent directories are created. " +
        "Paths are relative to workspace and cannot escape it; node_modules is read-only.",
      input: obj({ path: str("Workspace-relative file path"), content: str("Complete file contents") }, ["path", "content"]),
      run: (input) => {
        const path = text(input, "path")
        if (typeof input.content !== "string") throw new Error('"content" must be a string')
        const content = input.content
        if (content.length > MAX_WRITE) throw new Error(`file is larger than ${MAX_WRITE} bytes`)
        const resolved = inside(sandbox.workspace, path)
        mkdirSync(dirname(resolved), { recursive: true })
        const parent = realpathSync(dirname(resolved))
        if (parent !== sandbox.workspace && !parent.startsWith(`${sandbox.workspace}${sep}`)) {
          throw new Error(`path resolves outside the workspace: ${path}`)
        }
        if (existsSync(resolved)) {
          const real = realpathSync(resolved)
          if (real !== sandbox.workspace && !real.startsWith(`${sandbox.workspace}${sep}`)) {
            throw new Error(`refusing to overwrite a path outside the workspace: ${path}`)
          }
          if (!statSync(real).isFile()) throw new Error(`not a regular file: ${path}`)
        }
        writeFileSync(resolved, content)
        return { path, bytes: Buffer.byteLength(content), lines: content.split("\n").length }
      },
    },
    {
      name: "list_files",
      description: "List a directory inside the workspace. Shows name, type (file/dir/symlink) and size.",
      input: obj({ path: str("Workspace-relative directory, default .") }),
      run: (input) => {
        const path = typeof input.path === "string" && input.path.length > 0 ? input.path : "."
        const target = realInside(sandbox.workspace, path)
        if (!statSync(target).isDirectory()) throw new Error(`not a directory: ${path}`)
        const entries = readdirSync(target, { withFileTypes: true })
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(0, 200)
          .map((entry) => {
            const full = join(target, entry.name)
            return {
              name: entry.name,
              type: entry.isDirectory() ? "dir" : entry.isSymbolicLink() ? "symlink" : "file",
              size: entry.isFile() ? statSync(full).size : undefined,
            }
          })
        return { path, entries }
      },
    },
    {
      name: "run_script",
      description:
        "Start a Node.js script from the workspace in the background. The script runs in the sandbox with mineflayer available " +
        "and writes to the run transcript. Returns a runId; use read_transcript to follow it. Args are passed to the script.",
      input: obj(
        {
          path: str("Workspace-relative script path, e.g. scripts/fleet.mjs"),
          args: { type: "array", items: str("Argument"), maxItems: 32 },
        },
        ["path"],
      ),
      run: (input) => {
        const args = Array.isArray(input.args) ? input.args.filter((item): item is string => typeof item === "string") : []
        return runs.start(text(input, "path"), args)
      },
    },
    {
      name: "stop_script",
      description: "Stop a running script (SIGTERM, then SIGKILL after two seconds).",
      input: obj({ runId: str("Run ID from run_script or list_runs") }, ["runId"]),
      run: (input) => runs.stop(text(input, "runId")),
    },
    {
      name: "list_runs",
      description: "List all script runs with status, script path, start time and exit code.",
      input: obj({}),
      run: () => runs.list(),
    },
    {
      name: "read_transcript",
      description:
        "Read a run's transcript. It contains bot chat/whispers, bot lifecycle events, structured events from fleet.mjs, " +
        "and captured stdout/stderr. Use since=nextIndex from the previous read to get only new lines.",
      input: obj(
        {
          runId: str("Run ID from run_script or list_runs"),
          since: int("Only lines with index >= since; default 0", 0),
          limit: int("Max lines, default 200, max 500", 1, 500),
        },
        ["runId"],
      ),
      run: (input) =>
        runs.read(
          text(input, "runId"),
          Math.max(0, Math.floor(number(input, "since", 0))),
          Math.max(1, Math.min(500, Math.floor(number(input, "limit", 200)))),
        ),
    },
  ]
}

export async function runFleetTool(
  sandbox: Sandbox,
  runs: RunManager,
  name: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const tool = fleetTools(sandbox, runs).find((item) => item.name === name)
  if (!tool) throw new Error(`unknown fleet tool "${name}"`)
  return tool.run(input)
}
