import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"

// The game is 100% client-side, so production is static files on Cloudflare's edge.
// Alchemy's Pages.Deployment resource can't upload files, so this uses Workers Static Assets
// (an assets-only Worker; Cloudflare's successor to Pages for static sites).
export default Alchemy.Stack(
  "click-farm",
  {
    providers: Cloudflare.providers(),
    // Local state (infra/.alchemy, gitignored) until a CI deploy needs Cloudflare.state().
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const site = yield* Cloudflare.Website.StaticSite("ClickFarm", {
      cwd: "../packages/web",
      command: "pnpm build",
      outdir: "dist",
      // The web build bundles the sim and its patched dependencies from sibling packages.
      memo: {
        include: ["**/*", "../sim/src/**", "../../patches/**"],
        lockfile: true,
      },
      assets: {
        // Hash routing: every page is index.html; unknown paths should 404, not fall back.
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "404-page",
      },
    })
    return { url: site.url }
  }),
)
