import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import * as Effect from "effect/Effect"

/**
 * The game is a static SPA. Deploy with `pnpm deploy` (needs Cloudflare
 * credentials: see https://alchemy.run/cloudflare/setup).
 */
export default Alchemy.Stack(
  "FarmGaming",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const site = yield* Cloudflare.Website.Vite("Wayfarer", {
      assets: { notFoundHandling: "single-page-application" },
    })
    return { url: site.url }
  }),
)
