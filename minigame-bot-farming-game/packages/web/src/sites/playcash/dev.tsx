import { render } from "@solidjs/web"
import { createSignal, Show } from "solid-js"
import { minigames } from "@farm/sim"
import type { GameId, Json } from "@farm/sim"
import type { SiteTarget } from "../../shell/types.ts"
import { boot, currentGame, dispatch, ready, view } from "../../state/game.ts"
import { site } from "./index.tsx"
import { formatMoney } from "../../format.ts"
import { BannerAd } from "../../web-ads/index.tsx"

/**
 * Dev-only harness: the shell workstream is landing in parallel, so this boots the sim,
 * walks the story to beat 3 and mounts PlayCash with fake browser navigation.
 */

const Site = site.component

function readPath(): string {
  return location.hash.replace(/^#\/?/, "")
}

function go(target: SiteTarget): void {
  if (target.site !== "playcash") {
    setExternal(`${target.site}${target.path ? `/${target.path}` : ""}`)
    return
  }
  location.hash = target.path ?? ""
}

const [external, setExternal] = createSignal<string | null>(null)
const [path, setPath] = createSignal(readPath())

function openTab(target: SiteTarget): void {
  setExternal(`new tab → ${target.site}${target.path ? `/${target.path}` : ""}`)
}

const asObject = (value: Json | undefined): Record<string, Json> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, Json>) : {}
const asNumber = (value: Json | undefined): number => (typeof value === "number" ? value : 0)

/** Dev autopilot: enough perception to survive a Hoppy Gap session for a few dollars. */
function wantsTap(game: GameId, state: unknown): boolean {
  const vision = minigames[game].observe(state).vision
  if (game === "hop") {
    return asNumber(asObject(vision.bird).y) > asNumber(asObject(vision.gap).y) + 12
  }
  if (game === "stack") {
    return Math.abs(asNumber(asObject(vision.block).x) - asNumber(asObject(vision.top).x)) <= 1.4
  }
  return false
}

async function earn(rounds: number): Promise<void> {
  const game = currentGame()
  if (!game) return
  for (let round = 0; round < rounds; round++) {
    let played = 0
    let held = false
    for (let guard = 0; guard < 20000; guard++) {
      const screen = game.screen("personal")
      if (!screen) return
      if (screen.phase !== "game" && held) {
        game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: false })
        held = false
      }
      if (screen.phase === "ad") {
        if (screen.ad?.closable) {
          game.dispatch({ type: "input", deviceId: "personal", button: "closeAd", down: true })
          await game.advance(2)
          break
        }
        await game.advance(20)
        continue
      }
      if (screen.phase === "over") {
        await game.advance(20)
        continue
      }
      // A good session pays ~3x a rushed one; play for 15 s of game time, then lose.
      if (played < 900) {
        const tap = wantsTap(screen.game, screen.state)
        if (tap !== held) {
          game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: tap })
          held = tap
        }
        played++
      }
      await game.advance(1)
    }
  }
}

function DevBar() {
  return (
    <div class="dev-bar">
      <strong>PlayCash dev</strong>
      <button data-testid="dev-lobby" onClick={() => go({ site: "playcash", path: "" })}>
        lobby
      </button>
      <button data-testid="dev-join" onClick={() => go({ site: "playcash", path: "join" })}>
        join
      </button>
      <button data-testid="dev-game" onClick={() => go({ site: "playcash", path: "game/hop" })}>
        game
      </button>
      <button data-testid="dev-cashout" onClick={() => go({ site: "playcash", path: "cashout" })}>
        cashout
      </button>
      <button data-testid="dev-vip" onClick={() => go({ site: "playcash", path: "vip" })}>
        vip
      </button>
      <button data-testid="dev-account" onClick={() => go({ site: "playcash", path: "account" })}>
        account
      </button>
      <button data-testid="dev-open-bank" onClick={() => dispatch({ type: "openBank" })}>
        open bank
      </button>
      <button data-testid="dev-earn" onClick={() => void earn(4).catch((error) => console.error("earn failed", error))}>
        earn 4 ads
      </button>
      <span class="dev-balance" data-testid="dev-balance">
        {formatMoney(view()?.siteBalance ?? 0)}
      </span>
      <span class="dev-tick">tick {view()?.tick ?? 0}</span>
      <Show when={external()}>
        {(target) => (
          <span class="dev-external" data-testid="dev-external">
            {target()}
          </span>
        )}
      </Show>
    </div>
  )
}

async function bootHarness(): Promise<void> {
  await boot()
  for (let wait = 0; wait < 100 && !ready(); wait++) await new Promise((resolve) => setTimeout(resolve, 50))
  const game = currentGame()
  if (!game) return
  const mode = new URLSearchParams(location.search).get("mode")
  if (mode === "fresh") return
  const viewNow = game.view()
  if (viewNow.account.email === null) {
    game.dispatch({ type: "createEmail", username: "pcfan2008" })
    if (mode !== "email") {
      // 10 s of game time: the "you have been selected" mail arrives at beat 2.
      await game.advance(600)
    }
  }
  if (mode === "email") return
  if (!game.view().account.site) game.dispatch({ type: "joinSite" })
}

void bootHarness()

addEventListener("hashchange", () => setPath(readPath()))

function BannerGallery() {
  const row = { display: "flex", gap: "18px", "align-items": "flex-start", "flex-wrap": "wrap" } as const
  const section = {
    padding: "16px",
    background: "#dfe7f3",
    "border-radius": "8px",
    "margin-bottom": "18px",
  } as const
  return (
    <div style={{ padding: "18px", background: "#0d1b33" }}>
      <section style={section}>
        <h2 style={{ margin: "0 0 10px" }}>portal</h2>
        <div style={row}>
          <BannerAd size="leaderboard" seed={11} theme="portal" />
          <BannerAd size="rectangle" seed={12} theme="portal" />
          <BannerAd size="skyscraper" seed={13} theme="portal" />
        </div>
        <div style={{ ...row, "margin-top": "14px" }}>
          <BannerAd size="mobile" seed={14} theme="portal" />
        </div>
      </section>
      <section style={{ ...section, background: "#050a05" }}>
        <h2 style={{ margin: "0 0 10px", color: "#55ff9a" }}>darkweb</h2>
        <div style={row}>
          <BannerAd size="leaderboard" seed={21} theme="darkweb" />
          <BannerAd size="rectangle" seed={22} theme="darkweb" />
          <BannerAd size="skyscraper" seed={23} theme="darkweb" />
        </div>
        <div style={{ ...row, "margin-top": "14px" }}>
          <BannerAd size="mobile" seed={24} theme="darkweb" />
        </div>
      </section>
    </div>
  )
}

render(
  () => (
    <>
      {new URLSearchParams(location.search).has("banners") ? (
        <BannerGallery />
      ) : (
        <>
          <DevBar />
          <Show when={view()} fallback={<p style={{ color: "#9dbbe6", padding: "20px" }}>booting…</p>}>
            <Site path={path()} navigate={go} openTab={openTab} faviconFor={() => site.favicon()} />
          </Show>
        </>
      )}
    </>
  ),
  document.getElementById("app")!,
)
