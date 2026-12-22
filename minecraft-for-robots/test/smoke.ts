// Manual smoke test for the sandbox, run manager and plugin registration.
// Requires a Minecraft server on 127.0.0.1:25565. Run with: node test/smoke.ts
import { mkdirSync, rmSync } from "node:fs"

const runDir = "/tmp/opencode/fleet-smoke"
rmSync(runDir, { recursive: true, force: true })
mkdirSync(runDir, { recursive: true })
process.env.XDG_CONFIG_HOME = `${runDir}/.opencode-config`

const [{ OpenCode }, { prepareSandbox }, { RunManager }, { runFleetTool }, { createFleetPlugin }, { loadFleetConfig }, { SYSTEM_PROMPT }] =
  await Promise.all([
    import("@opencode/sdk"),
    import("../src/runtime.ts"),
    import("../src/runs.ts"),
    import("../src/tools.ts"),
    import("../src/plugin.ts"),
    import("../src/config.ts"),
    import("../src/prompt.ts"),
  ])

const config = loadFleetConfig({ MC_HOST: "127.0.0.1", MC_PORT: "25565", FLEET_MAX_BOTS: "2" })
const sandbox = prepareSandbox(runDir, config)
const runs = new RunManager(sandbox, config)

const host = await OpenCode.create({
  plugins: [createFleetPlugin(sandbox, runs)],
  config: {
    project: false,
    database: { path: `${runDir}/opencode.db` },
    content: JSON.stringify({
      default_agent: "fleet",
      agents: {
        fleet: {
          description: "fleet",
          mode: "primary",
          system: SYSTEM_PROMPT,
          permissions: [
            { action: "*", resource: "*", effect: "deny" },
            { action: "fleet_*", resource: "*", effect: "allow" },
          ],
        },
      },
    }),
  },
})

const agents = await host.agent.list()
console.log("agents", agents.data?.map((agent: any) => `${agent.id}:${agent.mode}`))

try {
  await runFleetTool(sandbox, runs, "write_file", {
    path: "scripts/probe.mjs",
    content: `import { createBot, shutdown, sleep, log } from "../fleet.mjs"
const bot = await createBot("smoke")
log({ type: "note", text: "hello from the sandbox" })
bot.chat("smoke test")
await sleep(1500)
await shutdown()
`,
  })
  await runFleetTool(sandbox, runs, "write_file", { path: "notes.md", content: "# probe\n" })
  console.log("\nlist_files", await runFleetTool(sandbox, runs, "list_files", { path: "." }))
  console.log("\nread_file", await runFleetTool(sandbox, runs, "read_file", { path: "notes.md" }))

  for (const [name, input] of [
    ["read escape", { path: "/etc/passwd" }],
    ["write escape", { path: "../escape.txt", content: "x" }],
    ["read node_modules", { path: "node_modules/mineflayer/README.md" }],
  ] as const) {
    try {
      await runFleetTool(sandbox, runs, name.startsWith("read") ? "read_file" : "write_file", input)
      console.log(name, "NOT BLOCKED")
    } catch (error) {
      console.log(name, "blocked:", error instanceof Error ? error.message : String(error))
    }
  }

  const run = (await runFleetTool(sandbox, runs, "run_script", { path: "scripts/probe.mjs" })) as { runId: string }
  console.log("\nrun", run)
  let since = 0
  const deadline = Date.now() + 60_000
  let spawned = false
  while (Date.now() < deadline) {
    const page = (await runFleetTool(sandbox, runs, "read_transcript", {
      runId: run.runId,
      since,
      limit: 500,
    })) as { lines: any[]; nextIndex: number; run: { status: string } }
    for (const line of page.lines) {
      console.log("  transcript", JSON.stringify(line))
      if (line?.type === "bot.spawn") spawned = true
    }
    since = page.nextIndex
    if (page.run.status !== "running") break
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  console.log("\nspawned", spawned)
  console.log("runs", await runFleetTool(sandbox, runs, "list_runs", {}))
} finally {
  runs.shutdown()
  await host.close()
}
