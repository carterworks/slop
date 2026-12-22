import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"
import { playwright } from "@vitest/browser-playwright"
import type { Plugin } from "vite"
import { codegen } from "./scripts/codegen.ts"
import { generateAll, writeDeclaration } from "./scripts/css-types.ts"
import { runtimeDeps } from "./scripts/runtime-deps.ts"

// Game and ad registries are generated from their folders before anything imports them.
codegen()

// A new or deleted game/ad folder regenerates the registry while the dev server runs.
const regen = (file: string) => {
  if (/src\/(games|ads)\/[^/]+\/(game\.ts|ui\.tsx|ad\.tsx)$/.test(file)) codegen()
}

const cssTypes = (): Plugin => ({
  name: "css-module-types",
  buildStart: () => void generateAll(),
  handleHotUpdate({ file }) {
    if (file.endsWith(".module.css")) writeDeclaration(file)
  },
  configureServer(server) {
    server.watcher.on("add", regen)
    server.watcher.on("unlink", regen)
  },
})

const chromePath = process.env.CHROME_PATH ?? "/run/current-system/sw/bin/google-chrome-stable"

export default defineConfig({
  plugins: [react(), cssTypes()],
  // Scratch folders (*-tmp, agent worktrees) aren't the app: changes there must not reload
  // the owner's open game, and their HTML must not be scanned for deps (that re-bundles mid-session).
  server: { allowedHosts: true, watch: { ignored: ["**/*-tmp/**", "**/.claude/**"] } },
  worker: { format: "es" },
  // Pre-bundle every dep src/ imports, including ones only lazy chunks and the bot worker use.
  // A dep discovered mid-session makes Vite re-bundle, and the new bundle carries a second
  // React: the FARMhand panel crashed with "Invalid hook call" and blanked the app.
  // Never hand-list deps here; scripts/runtime-deps.ts finds them.
  optimizeDeps: { include: runtimeDeps(), entries: ["index.html"] },
  build: { target: "es2023", sourcemap: true },
  css: { modules: { localsConvention: "camelCaseOnly" } },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.browser.test.{ts,tsx}"],
        },
      },
      {
        extends: true,
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.{ts,tsx}"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { executablePath: chromePath } }),
            viewport: { width: 1280, height: 800 },
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
})
