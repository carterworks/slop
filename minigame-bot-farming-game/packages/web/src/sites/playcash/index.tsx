import { createEffect, createMemo, createSignal, Match, Show, Switch } from "solid-js"
import type { GameId } from "@farm/sim"
import type { SiteDef, SiteProps } from "../../shell/types.ts"
import { view } from "../../state/game.ts"
import { badgesFor, GAME_META, GAME_NAMES, isGameId, playerHandle, rankedPlayers, type Category } from "./data.ts"
import {
  LeaderboardBanner,
  MobileBanner,
  PortalFooter,
  PortalHeader,
  PortalNav,
  PortalRail,
  SkyscraperBanner,
  PageHeading,
} from "./chrome.tsx"
import { Lobby } from "./lobby.tsx"
import { JoinPage } from "./join.tsx"
import { PlayerPage } from "./player.tsx"
import { CashOutPage } from "./cashout.tsx"
import { VipPage } from "./vip.tsx"
import { AccountPage } from "./account.tsx"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./styles.css"

type Route =
  | { readonly kind: "lobby" }
  | { readonly kind: "join" }
  | { readonly kind: "game"; readonly id: GameId | null }
  | { readonly kind: "cashout" }
  | { readonly kind: "vip" }
  | { readonly kind: "account" }
  | { readonly kind: "help" }
  | { readonly kind: "missing" }

export function parsePath(path: string): Route {
  const clean = path.replace(/^\/+|\/+$/g, "")
  if (clean === "") return { kind: "lobby" }
  const [head, tail] = clean.split("/")
  switch (head) {
    case "join":
      return { kind: "join" }
    case "game":
      if (tail === undefined) return { kind: "game", id: null }
      return isGameId(tail) ? { kind: "game", id: tail } : { kind: "missing" }
    case "cashout":
      return { kind: "cashout" }
    case "vip":
      return { kind: "vip" }
    case "account":
      return { kind: "account" }
    case "help":
      return { kind: "help" }
    default:
      return { kind: "missing" }
  }
}

export function PlayCash(props: SiteProps) {
  const [tab, setTab] = createSignal<Category>("hot")
  const [query, setQuery] = createSignal("")
  const route = createMemo(() => parsePath(props.path))
  const joined = () => view()?.account.site ?? false
  const email = () => view()?.account.email ?? null
  const cash = () => view()?.siteBalance ?? 0
  const rate = () => view()?.devices.find((device) => device.id === "personal")?.earningsPerMinute ?? 0
  const players = createMemo(() => rankedPlayers(playerHandle(email()), view()?.lifetimeEarnings ?? 0))
  const badges = createMemo(() =>
    badgesFor({
      ads: view()?.stats.adsCompleted ?? 0,
      cash: view()?.cash ?? 0,
      ownedGames: view()?.ownedGames.length ?? 0,
      extension: view()?.account.extension ?? false,
      siteBalance: view()?.siteBalance ?? 0,
    }),
  )
  const gameId = (): GameId | null => {
    const current = route()
    return current.kind === "game" ? current.id : null
  }
  const activeTab = (): Category | null => {
    const current = route()
    if (current.kind === "lobby") return tab()
    if (current.kind === "cashout") return "paid"
    if (current.kind === "game") return current.id ? GAME_META[current.id].kind : null
    return null
  }

  // Direct links to a game before signing up go through the join page, not a dead arcade.
  createEffect(
    () => {
      const current = view()
      return {
        ready: current !== null,
        joined: current?.account.site ?? false,
        kind: route().kind,
      }
    },
    (state) => {
      // Wait for the first view so a reload of game/<id> with an existing account is not bounced.
      if (!state.ready || state.joined || state.kind !== "game") return
      props.navigate({ site: "playcash", path: "join" })
    },
  )

  return (
    <div class="site-playcash">
      <div class="pc-wrap">
        <LeaderboardBanner />
        <PortalHeader
          joined={joined()}
          balance={cash()}
          rate={rate()}
          query={query()}
          setQuery={setQuery}
          onSearch={() => {
            setTab("hot")
            props.navigate({ site: "playcash", path: "" })
          }}
          navigate={props.navigate}
        />
        <PortalNav active={activeTab()} setTab={setTab} navigate={props.navigate} />
        <MobileBanner />

        <div class="pc-shell">
          <main class="pc-main" data-testid="pc-content">
            <Switch>
              <Match when={route().kind === "lobby"}>
                <Lobby navigate={props.navigate} tab={tab()} query={query()} setQuery={setQuery} joined={joined()} />
              </Match>
              <Match when={route().kind === "join"}>
                <JoinPage navigate={props.navigate} openTab={props.openTab} joined={joined()} email={email()} />
              </Match>
              <Match when={route().kind === "game"}>
                <Show
                  when={joined()}
                  fallback={
                    <JoinPage navigate={props.navigate} openTab={props.openTab} joined={false} email={email()} />
                  }
                >
                  <PlayerPage gameId={gameId()} navigate={props.navigate} />
                </Show>
              </Match>
              <Match when={route().kind === "cashout"}>
                <CashOutPage navigate={props.navigate} openTab={props.openTab} joined={joined()} />
              </Match>
              <Match when={route().kind === "vip"}>
                <VipPage navigate={props.navigate} joined={joined()} />
              </Match>
              <Match when={route().kind === "account"}>
                <AccountPage navigate={props.navigate} joined={joined()} />
              </Match>
              <Match when={route().kind === "help"}>
                <HelpPage navigate={props.navigate} />
              </Match>
              <Match when={route().kind === "missing"}>
                <MissingPage navigate={props.navigate} />
              </Match>
            </Switch>
          </main>
          <PortalRail players={players()} badges={badges()} />
          <SkyscraperBanner />
        </div>

        <PortalFooter navigate={props.navigate} />
      </div>
    </div>
  )
}

function HelpPage(props: { navigate: SiteProps["navigate"] }) {
  return (
    <div class="pc-narrow">
      <PageHeading
        eyebrow="HELP CENTER"
        title="Help is a strong word."
        blurb="Answers to the questions players ask most, in the order the ad network prefers."
      />
      <section class="pc-panel pc-faq">
        <div class="pc-panel-head">
          <span>Frequently asked, rarely answered</span>
        </div>
        <dl>
          <dt>How do I get paid?</dt>
          <dd>Finish a round, watch the ad, close it when the × is ready. The balance moves. That is the whole job.</dd>
          <dt>Why did my ad pay nothing?</dt>
          <dd>
            Rounds under two seconds count as invalid traffic. The network is very serious about this, except when it is
            not.
          </dd>
          <dt>Where is my money?</dt>
          <dd>
            PlayCash credits live on this site. Cash out at $2 to send them to Neighborly Bank, minus a 5% processing
            fee. Pending transfers show a countdown on the cash-out page.
          </dd>
          <dt>Is this a real job?</dt>
          <dd>No. It is a parody of a real job, which is arguably worse, but pays the same amount of real money.</dd>
          <dt>Who is "OpenBid"?</dt>
          <dd>The ad network. It pays for impressions, sets the rules, and has never once been described as cuddly.</dd>
        </dl>
      </section>
      <button class="pc-btn pc-btn-blue" onClick={() => props.navigate({ site: "playcash", path: "" })}>
        BACK TO THE ARCADE
      </button>
    </div>
  )
}

function MissingPage(props: { navigate: SiteProps["navigate"] }) {
  return (
    <div class="pc-narrow">
      <section class="pc-panel pc-empty pc-404">
        <p class="pc-eyebrow">ERROR 404 · FILE NOT FOUND</p>
        <strong>This page is still buffering.</strong>
        <p>
          It may have been moved, deleted, or sold to an ad network. The arcade is still where you left it, minus the
          dignity.
        </p>
        <button class="pc-btn pc-btn-gold" onClick={() => props.navigate({ site: "playcash", path: "" })}>
          BACK TO THE ARCADE
        </button>
      </section>
    </div>
  )
}

function favicon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="7" fill="#ffd23f" stroke="#8a4b00" stroke-width="1.2" />
      <circle cx="8" cy="8" r="4.6" fill="none" stroke="#c98a00" stroke-width="0.7" />
      <text x="8" y="11.4" text-anchor="middle" font-size="8.5" font-weight="bold" fill="#5a2d00">
        $
      </text>
    </svg>
  )
}

function titleFor(path: string): string {
  const route = parsePath(path)
  switch (route.kind) {
    case "lobby":
      return "PlayCash — Get PAID to Play!"
    case "join":
      return "Free Sign-Up — PlayCash"
    case "cashout":
      return "Cash Out — PlayCash"
    case "vip":
      return "PlayCash VIP — Earn More Per Ad"
    case "account":
      return "My PlayCash Account"
    case "help":
      return "Help Center — PlayCash"
    case "missing":
      return "Page Not Found — PlayCash"
    case "game":
      return route.id === null ? "Choose a Game — PlayCash" : `${GAME_NAMES[route.id]} — PlayCash`
  }
}

export const site: SiteDef = {
  id: "playcash",
  host: "playcash.win",
  title: titleFor,
  secure: false,
  favicon,
  reachable: (current) => current.account.email !== null,
  component: PlayCash,
}
