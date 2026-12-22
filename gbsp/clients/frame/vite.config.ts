import { defineConfig } from "vite";
import { preactAliases, quiet } from "./vite.mjs";

export default defineConfig({
  base: "./",
  root: "specimen",
  oxc: { jsx: { runtime: "automatic", importSource: "react" } },
  resolve: { alias: preactAliases() },
  build: { outDir: "../specimen-dist", emptyOutDir: true, rolldownOptions: quiet },
});
