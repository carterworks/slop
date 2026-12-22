// The package as it would be published: every export in publishConfig is built, the modules leave
// React and Base UI to the user and import no stylesheet or source, and the styles keep their layer.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function checkLibrary(root) {
  const { publishConfig, files } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  for (const [name, target] of Object.entries(publishConfig.exports)) {
    for (const path of typeof target === "string" ? [target] : Object.values(target)) {
      if (!existsSync(join(root, path))) throw new Error(`the library's export ${name} names ${path}, which was not built`);
      if (!files.some((f) => path.replace(/^\.\//, "").startsWith(f))) throw new Error(`the library's export ${name} names ${path}, which is not in files`);
    }
  }
  const dist = join(root, "dist");
  for (const file of readdirSync(dist)) {
    const text = readFileSync(join(dist, file), "utf8");
    if (file.endsWith(".js")) {
      for (const [, from] of text.matchAll(/(?:from|import)\s*["']([^"']+)["']/g)) {
        if (!/^(\.\/[\w.-]+\.js|react(\/jsx-runtime)?|react-dom|@base-ui\/react\/[\w-]+)$/.test(from)) throw new Error(`dist/${file} imports ${from}, which a user of the library would not have`);
      }
    }
    if (file.endsWith(".d.ts") && /\.css["']/.test(text)) throw new Error(`dist/${file} names a stylesheet that is not in the library`);
  }
  if (!readFileSync(join(dist, "frame.css"), "utf8").includes("@layer frame")) throw new Error("dist/frame.css lost the frame's cascade layer");
}
