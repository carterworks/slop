const fs = require("node:fs")

function deny() {
  const error = new Error("symlink and hardlink creation are disabled in the sandbox")
  error.code = "ERR_ACCESS_DENIED"
  throw error
}

for (const name of ["symlink", "symlinkSync", "link", "linkSync"]) {
  if (typeof fs[name] === "function") fs[name] = deny
}

for (const name of [
  "chmod",
  "chmodSync",
  "lchmod",
  "lchmodSync",
  "chown",
  "chownSync",
  "lchown",
  "lchownSync",
  "utimes",
  "utimesSync",
  "lutimes",
  "lutimesSync",
  "truncate",
  "truncateSync",
]) {
  if (typeof fs[name] === "function") fs[name] = deny
}

if (fs.promises) {
  for (const name of ["symlink", "link", "chmod", "lchmod", "chown", "lchown", "utimes", "lutimes", "truncate"]) {
    if (typeof fs.promises[name] === "function") fs.promises[name] = async () => deny()
  }
}

try {
  const promises = require("node:fs/promises")
  for (const name of ["symlink", "link", "chmod", "lchmod", "chown", "lchown", "utimes", "lutimes", "truncate"]) {
    if (typeof promises[name] === "function") promises[name] = async () => deny()
  }
} catch {
  // The module namespace may be frozen; the fs.promises patch still covers the common path.
}
