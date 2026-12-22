import solid from "@solidjs/vite-plugin"
import { defineConfig, type Plugin } from "vite"

// psychoscript (and acorn, its parser) only arrive through the sim's dynamic import.
// Keeping them in their own lazily-loaded chunk protects the initial JS budget.
const botRuntimeGroup = {
  name: "bot-runtime",
  test: /[\\/]node_modules[\\/].*[\\/](psychoscript|acorn)[\\/]/,
}

/**
 * The web app always injects the Worker bot runtime, so the sim's main-thread
 * psychoscript fallback is dead weight in the page bundle (and a second ~540 KB copy).
 */
const stubMainThreadPsychoscript = (): Plugin => ({
  name: "farm-stub-main-thread-psychoscript",
  apply: "build",
  enforce: "pre",
  resolveId(source) {
    if (source !== "psychoscript" || this.environment?.config.isWorker) return null
    return "\0farm-psychoscript-stub"
  },
  load(id) {
    if (id === "\0farm-psychoscript-stub") return "export {}"
    return null
  },
})

export default defineConfig({
  plugins: [stubMainThreadPsychoscript(), solid()],
  // ui-sdk: pre-bundling core separately from @ui-sdk/solid gives two copies and components throw in dev.
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  build: {
    // gallery.html is a dev-only playground; only index.html goes into the build.
    rolldownOptions: {
      input: { index: "index.html" },
      output: {
        codeSplitting: { groups: [botRuntimeGroup] },
        chunkFileNames: "assets/[name]-[hash].js",
      },
    },
  },
})
