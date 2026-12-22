import { Plugin } from "@opencode/plugin"
import { SYSTEM_PROMPT } from "./prompt.ts"
import type { RunManager } from "./runs.ts"
import type { Sandbox } from "./runtime.ts"
import { fleetTools } from "./tools.ts"

const FLEET_PERMISSIONS = [
  { action: "*", resource: "*", effect: "deny" as const },
  { action: "fleet_*", resource: "*", effect: "allow" as const },
]

const FLEET_DESCRIPTION = "Minecraft fleet engineer: writes and runs sandboxed bot scripts, never touches the world directly"

export function createFleetPlugin(sandbox: Sandbox, runs: RunManager): ReturnType<typeof Plugin.define> {
  return Plugin.define({
    id: "minecraft-fleet",
    async setup(ctx) {
      try {
        await ctx.tool.transform((editor) => {
          editor.namespace({ name: "fleet", description: "Minecraft fleet sandbox" })
          for (const tool of fleetTools(sandbox, runs)) {
            editor.add({
              name: tool.name,
              description: tool.description,
              input: tool.input as any,
              options: { namespace: "fleet" },
              execute: async (input: any) => {
                try {
                  return { content: JSON.stringify(await tool.run(input as Record<string, unknown>)) }
                } catch (error) {
                  const message = error instanceof Error ? error.message : String(error)
                  return {
                    content: JSON.stringify({ ok: false, error: message }),
                    metadata: { error: true },
                  }
                }
              },
            })
          }
        })
      } catch (error) {
        console.error("fleet tool registration failed", error)
        throw error
      }

      await ctx.agent.transform((agents) => {
        const agent = agents.get("fleet")
        if (!agent) return
        agent.description = FLEET_DESCRIPTION
        agent.system = SYSTEM_PROMPT
        agent.steps = 500
        agent.permissions = FLEET_PERMISSIONS
        agents.default("fleet")
      })

      // The sandbox is the whole security boundary: expose only the fleet_* tools.
      await ctx.session.hook("context", (event) => {
        for (const name of Object.keys(event.tools)) {
          if (!name.startsWith("fleet_")) delete event.tools[name]
        }
      })
    },
  })
}
