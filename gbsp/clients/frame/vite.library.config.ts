import { defineConfig } from "vite";
import { quiet } from "./vite.mjs";

// What would be published: compiled modules with React's names and Base UI left as imports, and
// one stylesheet, which the modules do not import.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    lib: { entry: { index: "src/index.ts", map: "src/map.tsx", collections: "src/collections.tsx", links: "src/links.tsx", inventory: "src/inventory.tsx", quests: "src/quests.tsx", character: "src/character.tsx" }, formats: ["es"], cssFileName: "frame" },
    rolldownOptions: { ...quiet, external: [/^react($|\/)/, /^react-dom($|\/)/, /^@base-ui\/react($|\/)/] },
  },
});
