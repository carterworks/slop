// An outside game plugin: the hub forwards /hello/… here with the prefix stripped, so this
// serves from its own root and the page uses relative URLs.
import { createServer } from "node:http";

const port = Number(process.env.PORT ?? 9100);
const started = new Date();

const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Hello</title>
<h1>Hello from an outside game plugin</h1>
<p>Started <span id="started"></span>; <span id="ticks">0</span> ticks since this page opened.</p>
<script>
  fetch("data.json").then((r) => r.json()).then((d) => { started.textContent = d.started; });
  new EventSource("events").onmessage = (e) => { ticks.textContent = e.data; };
</script>
`;

createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (path === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page);
  } else if (path === "/data.json") {
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ started }));
  } else if (path === "/data") {
    res.writeHead(302, { Location: "/data.json" }).end();
  } else if (path === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    let ticks = 0;
    const timer = setInterval(() => res.write(`data: ${++ticks}\n\n`), 1000);
    req.on("close", () => clearInterval(timer));
  } else {
    res.writeHead(404).end("not found\n");
  }
}).listen(port, "127.0.0.1", () => console.log(`hello: listening on http://127.0.0.1:${port}/`));
