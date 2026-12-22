// Test the full agent loop with a local OpenAI-compatible mock model.
// Run with: node test/mock-agent.ts
import { createServer } from "node:http"
import { mkdirSync, rmSync } from "node:fs"

const runDir = "/tmp/opencode/fleet-mock-agent"
rmSync(runDir, { recursive: true, force: true })
mkdirSync(runDir, { recursive: true })
process.env.XDG_CONFIG_HOME = `${runDir}/.opencode-config`

let requests = 0
let sawToolResult = false

function sse(res: import("node:http").ServerResponse, chunks: unknown[]): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  })
  for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`)
  res.write("data: [DONE]\n\n")
  res.end()
}

function completion(delta: Record<string, unknown>, finish: string | null = null) {
  return {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 1,
    model: "mock",
    choices: [{ index: 0, delta, finish_reason: finish }],
  }
}

const mock = createServer(async (req, res) => {
  let body = ""
  for await (const chunk of req) body += chunk
  requests++
  const json = body ? JSON.parse(body) : {}
  const messages = Array.isArray(json.messages) ? json.messages : []
  const isAgent = Array.isArray(json.tools) && json.tools.length > 0
  const hasToolResult = messages.some((message: any) => message.role === "tool")
  if (hasToolResult) {
    sawToolResult = true
    const toolMessage = messages.find((message: any) => message.role === "tool")
    console.log("MOCK TOOL RESULT", JSON.stringify(toolMessage).slice(0, 500))
  }

  if (json.stream === false) {
    const message = hasToolResult
      ? { role: "assistant", content: "RESULT: SUCCESS\nEVIDENCE: listed the workspace\nREMAINING: none" }
      : isAgent
        ? {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: { name: "fleet_list_files", arguments: JSON.stringify({ path: "." }) },
              },
            ],
          }
        : { role: "assistant", content: "Fleet sandbox test" }
    res.writeHead(200, { "content-type": "application/json" })
    res.end(
      JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion",
        created: 1,
        model: "mock",
        choices: [{ index: 0, message, finish_reason: isAgent && !hasToolResult ? "tool_calls" : "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    )
    return
  }

  if (hasToolResult) {
    sse(res, [
      completion({ role: "assistant", content: "RESULT: SUCCESS\nEVIDENCE: listed the workspace\nREMAINING: none" }),
      completion({}, "stop"),
    ])
  } else if (isAgent) {
    sse(res, [
      completion({
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "call_1",
            type: "function",
            function: { name: "fleet_list_files", arguments: JSON.stringify({ path: "." }) },
          },
        ],
      }),
      completion({}, "tool_calls"),
    ])
  } else {
    sse(res, [completion({ role: "assistant", content: "Fleet sandbox test" }), completion({}, "stop")])
  }
})

await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve))
const address = mock.address()
if (!address || typeof address === "string") throw new Error("mock server did not bind")
const baseURL = `http://127.0.0.1:${address.port}/v1`
console.log("mock", baseURL)

const [{ prepareSandbox }, { RunManager }, { loadFleetConfig }] = await Promise.all([
  import("../src/runtime.ts"),
  import("../src/runs.ts"),
  import("../src/config.ts"),
])
const config = loadFleetConfig({})
const sandbox = prepareSandbox(runDir, config)
process.chdir(sandbox.workspace)

const [{ OpenCode }, { createFleetPlugin }, { SYSTEM_PROMPT }, { collect, printEventStream }] = await Promise.all([
  import("@opencode/sdk"),
  import("../src/plugin.ts"),
  import("../src/prompt.ts"),
  import("../src/opencode.ts"),
])

const runs = new RunManager(sandbox, config)
const host = await OpenCode.create({
  plugins: [createFleetPlugin(sandbox, runs)],
  config: {
    project: false,
    database: { path: `${runDir}/opencode.db` },
    content: JSON.stringify({
      default_agent: "fleet",
      providers: {
        mock: {
          name: "Mock",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL, apiKey: "test" },
          models: {
            mock: {
              modelID: "mock",
              name: "Mock",
              type: "chat",
              capabilities: { tools: true, input: ["text"], output: ["text"], temperature: true },
              limit: { context: 100000, output: 10000 },
            },
          },
        },
      },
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

console.log("providers", (await host.provider.list()).data.map((provider: any) => provider.id))
const session = await host.sessions.create({
  agent: "fleet",
  model: { providerID: "mock", id: "mock" },
  location: { directory: sandbox.workspace },
})
const stop = { value: false }
const controller = new AbortController()
printEventStream(host, session.id, stop, controller.signal)
await host.sessions.prompt({ sessionID: session.id, text: "Do the thing." })
await Promise.race([
  host.experimental.session.wait({ sessionID: session.id }),
  new Promise((resolve) => setTimeout(resolve, 30_000)),
])
stop.value = true
controller.abort()
const result = await collect(host, session.id)
console.log("requests", requests)
console.log("sawToolResult", sawToolResult)
console.log("report", result.report)
console.log("transcript", result.transcript.slice(0, 4000))
runs.shutdown()
await host.close()
mock.close()
if (!sawToolResult || !result.report.includes("RESULT: SUCCESS")) process.exitCode = 1
