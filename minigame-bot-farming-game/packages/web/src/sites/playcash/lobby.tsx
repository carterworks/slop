import { createMemo, For, Show } from "solid-js"
import type { GameDef } from "@farm/sim"
import type { SiteTarget } from "../../shell/types.ts"
import { currentGame, view } from "../../state/game.ts"
import { formatMoney, formatNumber } from "../../format.ts"
import { GameThumb } from "./thumb.tsx"
import { CATEGORY_TABS, formatPlays, GAME_META, matchesCategory, starGlyphs, type Category } from "./data.ts"

type Navigate = (target: SiteTarget) => void

function tabLabel(tab: Category): string {
  return CATEGORY_TABS.find((candidate) => candidate.id === tab)?.label ?? "Hot"
}

export function Lobby(props: {
  navigate: Navigate
  tab: Category
  query: string
  setQuery: (value: string) => void
  joined: boolean
}) {
  const catalog = () => {
    view()
    return currentGame()?.catalog.games ?? []
  }
  const games = createMemo<readonly GameDef[]>(() => {
    const needle = props.query.trim().toLowerCase()
    const tab = props.tab === "paid" ? "hot" : props.tab
    return catalog().filter((game) => {
      const meta = GAME_META[game.id]
      if (!matchesCategory(meta, tab)) return false
      if (needle.length === 0) return true
      return `${game.name} ${game.tagline} ${meta.blurb}`.toLowerCase().includes(needle)
    })
  })
  const owned = (id: GameDef["id"]) => view()?.ownedGames.includes(id) ?? false
  const firstOwned = () => catalog().find((game) => owned(game.id)) ?? catalog()[0]
  const balance = () => view()?.siteBalance ?? 0

  const playNow = () => {
    if (!props.joined) {
      props.navigate({ site: "playcash", path: "join" })
      return
    }
    const game = firstOwned()
    props.navigate({ site: "playcash", path: game ? `game/${game.id}` : "game" })
  }

  return (
    <div class="pc-lobby">
      <section class="pc-hero">
        <div class="pc-hero-copy">
          <p class="pc-hero-kicker">★ THE #1 GET-PAID-TO-PLAY ARCADE ★</p>
          <h2>
            PLAY GAMES.
            <br />
            <span>GET PAID.</span>
          </h2>
          <p class="pc-hero-sub">
            Real advertisers. Real payouts. Real easy. Every round ends with a short word from our sponsors, and every
            sponsor pays you.
          </p>
          <div class="pc-hero-actions">
            <button class="pc-btn pc-btn-gold pc-btn-big" onClick={playNow} data-testid="pc-hero-play">
              {props.joined ? "PLAY NOW ▶" : "CREATE FREE ACCOUNT — 13+"}
            </button>
            <button
              class="pc-btn pc-btn-ghost pc-btn-big"
              onClick={() => props.navigate({ site: "playcash", path: props.joined ? "cashout" : "join" })}
            >
              HOW PAYOUTS WORK
            </button>
          </div>
          <p class="pc-hero-fine">
            Free to join. No credit card. No interviews. No experience necessary, though experience helps.
          </p>
        </div>
        <div class="pc-hero-stats">
          <div class="pc-hero-stat">
            <span>Your balance</span>
            <strong data-testid="pc-lobby-balance">{formatMoney(balance())}</strong>
          </div>
          <div class="pc-hero-stat">
            <span>Ads watched</span>
            <strong>{formatNumber(view()?.stats.adsCompleted ?? 0)}</strong>
          </div>
          <div class="pc-hero-stat">
            <span>Lifetime earned</span>
            <strong>{formatMoney(view()?.lifetimeEarnings ?? 0)}</strong>
          </div>
          <p class="pc-hero-stamp">PAID WEEKLY*</p>
          <p class="pc-hero-stamp-fine">*when you cash out, which is up to you</p>
        </div>
      </section>

      <div class="pc-lobby-bar">
        <h2>
          {tabLabel(props.tab)} Games <span class="pc-lobby-count">({games().length})</span>
        </h2>
        <span class="pc-lobby-note">
          {props.query.trim().length > 0 ? `search: “${props.query.trim()}”` : "all four games · payouts vary"}
        </span>
      </div>

      <Show
        when={games().length > 0}
        fallback={
          <div class="pc-panel pc-empty">
            <strong>No games matched that.</strong>
            <p>Try fewer letters, or fewer expectations.</p>
            <button class="pc-btn pc-btn-blue" onClick={() => props.setQuery("")}>
              Clear search
            </button>
          </div>
        }
      >
        <div class="pc-grid">
          <For each={games()} keyed={(game) => game.id}>
            {(entry) => {
              const game = entry()
              const meta = GAME_META[game.id]
              const isOwned = () => owned(game.id)
              return (
                <button
                  class={["pc-tile", isOwned() ? "owned" : "locked"]}
                  onClick={() => props.navigate({ site: "playcash", path: `game/${game.id}` })}
                  data-testid={`pc-game-${game.id}`}
                >
                  <span class="pc-thumb">
                    <GameThumb game={game.id} name={game.name} />
                    <Show when={meta.ribbon}>
                      {(ribbon) => (
                        <span class={`pc-ribbon pc-ribbon-${ribbon() === "HOT!" ? "hot" : "new"}`}>{ribbon()}</span>
                      )}
                    </Show>
                    <span class="pc-thumb-play">PLAY NOW ▶</span>
                    <Show when={!isOwned()}>
                      <span class="pc-thumb-lock">UNLOCK {formatMoney(game.price)}</span>
                    </Show>
                  </span>
                  <span class="pc-tile-body">
                    <span class="pc-tile-name">
                      {game.name}
                      <Show when={!isOwned()}>
                        <span class="pc-tile-price">{formatMoney(game.price)}</span>
                      </Show>
                    </span>
                    <span class="pc-tile-blurb">{meta.blurb}</span>
                    <span class="pc-tile-meta">
                      <span class="pc-stars" aria-label={`${meta.rating.toFixed(1)} out of 5`}>
                        <span aria-hidden="true">{starGlyphs(meta.rating)}</span> {meta.rating.toFixed(1)}
                      </span>
                      <span>{formatPlays(meta.plays)}</span>
                    </span>
                    <span class="pc-tile-foot">
                      <span class="pc-tile-pay">×{game.adMultiplier.toFixed(1)} ad pay</span>
                      <span class={["pc-play-chip", isOwned() ? "" : "locked"]}>{isOwned() ? "PLAY" : "GET"}</span>
                    </span>
                  </span>
                </button>
              )
            }}
          </For>
        </div>
      </Show>

      <Show when={!props.joined}>
        <section class="pc-join-strip" data-testid="pc-join-strip">
          <div>
            <strong>Not a member yet?</strong>
            <p>Create a free account, play Hoppy Gap, and watch your first ad pay for itself.</p>
          </div>
          <button
            class="pc-btn pc-btn-gold pc-btn-big"
            onClick={() => props.navigate({ site: "playcash", path: "join" })}
            data-testid="pc-join-cta"
          >
            JOIN PLAYCASH — IT'S FREE
          </button>
        </section>
      </Show>

      <section class="pc-how" aria-label="How PlayCash works">
        <div class="pc-how-step">
          <span class="pc-how-num">1</span>
          <strong>PLAY A GAME</strong>
          <p>Rounds last seconds. Losing is part of the business model.</p>
        </div>
        <div class="pc-how-step">
          <span class="pc-how-num">2</span>
          <strong>WATCH THE AD</strong>
          <p>Close it once the × is ready. Your sponsor pays for the impression.</p>
        </div>
        <div class="pc-how-step">
          <span class="pc-how-num">3</span>
          <strong>GET PAID</strong>
          <p>Cash out to Neighborly Bank at $2. A small 5% fee keeps the lights on.</p>
        </div>
      </section>

      <Show when={props.joined}>
        <section class="pc-vip-strip">
          <div>
            <p class="pc-vip-kicker">★★★ VIP MEMBERS EARN MORE ★★★</p>
            <strong>Silver pays 1.6×. Gold pays 3×.</strong>
            <p>Same games. Same ads. A much better attitude about the ads.</p>
          </div>
          <button class="pc-btn pc-btn-gold" onClick={() => props.navigate({ site: "playcash", path: "vip" })}>
            SEE VIP PLANS
          </button>
        </section>
      </Show>

      <p class="pc-disclaimer">
        PlayCash is a parody. No real advertiser paid for anything here. Payouts are simulated, the bank is imaginary,
        and the fee is still 5%.
      </p>
    </div>
  )
}
