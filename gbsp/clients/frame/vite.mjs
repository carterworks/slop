import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// The frame imports React's names and the client runs Preact under them. The paths are absolute
// and found from the client's folder: Vite resolves an alias from the importing file's folder, and
// neither the frame's nor Base UI's has the client's Preact.
export function preactAliases(root = process.cwd()) {
  const dir = dirname(createRequire(join(root, "package.json")).resolve("preact/package.json"));
  const { exports } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const file = (name) => join(dir, exports[name].import ?? exports[name].default);
  return [
    { find: /^react-dom\/client$/, replacement: file("./compat/client") },
    { find: /^react-dom$/, replacement: file("./compat") },
    { find: /^react\/jsx-(dev-)?runtime$/, replacement: file("./jsx-runtime") },
    { find: /^react$/, replacement: file("./compat") },
  ];
}

// Base UI marks its modules "use client", for React's server rendering; a client's bundle has no
// use for it, and Vite warns once for each module.
export const quiet = {
  onLog(level, log, handler) {
    if (log.code !== "MODULE_LEVEL_DIRECTIVE") handler(level, log);
  },
};

// A client's Vite config: relative URLs, Preact under React's names, and the dev server sends the
// game's documents to a hub on port 8787.
export function client({ id, documents = [], ...rest }) {
  return {
    base: "./",
    oxc: { jsx: { runtime: "automatic", importSource: "react" } },
    resolve: { alias: preactAliases() },
    build: {
      // dist/.gitignore is tracked so that go:embed always finds the folder; clearing it would delete it.
      emptyOutDir: false,
      rolldownOptions: quiet,
    },
    plugins: [
      {
        name: "clear-assets",
        buildStart() {
          rmSync("dist/assets", { recursive: true, force: true });
        },
      },
    ],
    server: {
      proxy: Object.fromEntries(["events", "tiles", ...documents].map((path) => [`/${path}`, { target: "http://localhost:8787", rewrite: (url) => `/${id}${url}` }])),
    },
    ...rest,
  };
}
