import { execSync } from "node:child_process"
import { defineConfig, devices } from "@playwright/test"

const chromePath = process.env.CHROME_PATH ?? "/run/current-system/sw/bin/google-chrome-stable"
const port = 4319

/**
 * Safari's engine (WebKit) for the iPhone project. Playwright's own download doesn't run on
 * NixOS; nixpkgs builds a patched one. WEBKIT_PATH overrides; without either, the project is
 * skipped with a warning rather than failing the run.
 */
function webkitPath(): string | null {
  if (process.env.WEBKIT_PATH) return process.env.WEBKIT_PATH
  try {
    const store = execSync(
      "nix build --no-link --print-out-paths nixpkgs#playwright-driver.browsers",
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim()
    const dir = execSync(`ls -d ${store}/webkit-*`, { encoding: "utf8" }).trim()
    return `${dir}/pw_run.sh`
  } catch {
    console.warn("No WebKit found (set WEBKIT_PATH or install nix); skipping the iphone project.")
    return null
  }
}
const webkit = webkitPath()

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  timeout: 30_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    launchOptions: { executablePath: chromePath },
    trace: "retain-on-failure",
  },
  webServer: {
    // Always rebuild: previewing a stale dist/ silently tests old code.
    command: `pnpm exec vite build && pnpm exec vite preview --port ${port} --strictPort`,
    port,
    reuseExistingServer: false,
  },
  projects: [
    { name: "desktop", testMatch: /e2e\/.*\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile",
      testMatch: /e2e\/.*\.spec\.ts/,
      use: { ...devices["Pixel 7"], browserName: "chromium" },
    },
    { name: "perf", testMatch: /perf\/.*\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    ...(webkit
      ? [
          {
            name: "iphone",
            testMatch: /webkit\/.*\.spec\.ts/,
            use: { ...devices["iPhone 13"], launchOptions: { executablePath: webkit } },
          },
        ]
      : []),
  ],
})
