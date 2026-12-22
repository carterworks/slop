// node tools/playtest.mjs [port=8130] [host ...]
// Serves the game and tapes everyone who plays it into playtests/. Read a tape with replay.mjs.
import { createServer } from "node:http"
import { mkdir, open, writeFile } from "node:fs/promises"
import { serveFile } from "./serve.mjs"

const LIMIT = 64 << 20
const home = new URL("../playtests/", import.meta.url).pathname

async function read(req) {
  const parts = []
  let size = 0
  for await (const part of req) {
    if ((size += part.length) > LIMIT) throw new Error("too big")
    parts.push(part)
  }
  return Buffer.concat(parts)
}

async function begin(req, res) {
  const id = new Date().toISOString().slice(0, 23).replace(/[:.]/g, "-")
  const wasm = await read(req)
  await mkdir(home + id, { recursive: true })
  await writeFile(`${home}${id}/bunny.wasm`, wasm)
  await writeFile(`${home}${id}/tape`, "")
  console.log(`${id} started`)
  res.end(id)
}

async function append(req, res, id, at) {
  const words = await read(req)
  if (at + words.length > LIMIT) throw new Error("too big")
  const tape = await open(`${home}${id}/tape`, "r+")
  await tape.write(words, 0, words.length, at)
  await tape.close()
  res.end()
}

async function handle(req, res) {
  const { pathname, searchParams } = new URL(req.url, "http://x")
  if (req.method === "GET" && pathname === "/" && !searchParams.has("playtest")) return res.writeHead(302, { location: "/?playtest" }).end()
  if (req.method !== "POST") return serveFile(req, res)
  if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return res.writeHead(403).end()
  try {
    const id = pathname.match(/^\/playtest\/([\dTZ-]+)$/)?.[1]
    const at = Number(searchParams.get("at"))
    if (pathname === "/playtest") await begin(req, res)
    else if (id && Number.isSafeInteger(at) && at >= 0) await append(req, res, id, at)
    else res.writeHead(404).end()
  } catch (error) {
    console.error(error.message)
    res.writeHead(500).end()
  }
}

export function listen(port, host) {
  const server = createServer(handle)
  return new Promise((ready) => server.listen(port, host, () => ready(server)))
}

if (import.meta.main) {
  const [port = 8130, ...hosts] = process.argv.slice(2)
  for (const host of hosts.length ? hosts : ["localhost"]) {
    await listen(Number(port), host)
    console.log(`http://${host}:${port}/`)
  }
}
