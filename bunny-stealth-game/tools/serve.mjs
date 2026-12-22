import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, join, normalize } from "node:path"

const root = new URL("../web/", import.meta.url).pathname
const types = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".png": "image/png" }

export async function serveFile(req, res) {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname))
  const file = path.endsWith("/") ? `${path}index.html` : path
  try {
    const body = await readFile(join(root, file))
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body)
  } catch {
    res.writeHead(404).end()
  }
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 8130)
  createServer(serveFile).listen(port, () => console.log(`http://localhost:${port}/`))
}
