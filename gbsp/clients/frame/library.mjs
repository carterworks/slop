// The library's types keep each module's `import "./base.css"`, but the library has one stylesheet,
// frame.css, so a user's type checker would look for files that are not there.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = join(import.meta.dirname, "dist");
for (const file of readdirSync(dist).filter((f) => f.endsWith(".d.ts"))) {
  const path = join(dist, file);
  writeFileSync(path, readFileSync(path, "utf8").replace(/^import "\.\/[\w.-]+\.css";\n/gm, ""));
}
