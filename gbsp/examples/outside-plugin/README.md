# An outside game plugin

A game plugin written outside this repo runs as its own program, in any language, and the hub forwards its URL prefix to it ([ADR 0001](../../docs/adr/0001-game-plugins-are-compiled-into-the-hub.md)). `hello.mjs` is the smallest one: a Node script with no dependencies that serves a page, a JSON document (`data.json`), a redirect to it (`data`) and an event stream (`events`).

1. Start it: `node examples/outside-plugin/hello.mjs` (set `PORT` to listen somewhere other than 9100).
2. List it in the hub's config file and restart the hub:

   ```json
   {
     "outside": [
       { "id": "hello", "name": "Hello", "address": "127.0.0.1:9100" }
     ]
   }
   ```

3. Open the hub's home page; Hello is listed beside the built-in games, at `/hello/`.

What the hub does and does not do:

- It strips the prefix, so the program serves from its own root (`/hello/data.json` reaches it as `/data.json`). Use relative URLs in its pages so they work under any prefix.
- It sends `X-Forwarded-Prefix: /hello` with each request and moves a root-relative redirect (`Location: /data.json`) and cookie `Path` the program sends back under the prefix (`/hello/data.json`), so the program can use root-relative paths and cookies of its own. An absolute URL is left alone, whatever its host, since one built from `X-Forwarded-Host` and `X-Forwarded-Prefix` already holds the prefix; `/data` in `hello.mjs` shows the root-relative kind.
- It forwards only `GET` and `HEAD`, since the hub only reads a game ([CONTRIBUTING](../../CONTRIBUTING.md#rules) rule 1). Any other method is answered `405 Method Not Allowed` by the hub and never reaches the program.
- It passes event streams through as they are written.
- It does not start or watch the program. While the program is not running, `/hello/` is a 502 page that says so.
- The `id` must not be a built-in game's, and the `address` must be `host:port`; the hub refuses to start otherwise.
- The program only needs to be reachable by the hub, so `hello.mjs` listens on 127.0.0.1.
