import { For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { SiteTarget } from "../../shell/types.ts"
import type { Badge, RankedPlayer } from "./data.ts"
import { avatarColor, initials } from "./data.ts"
import { formatMoney, formatRate } from "../../format.ts"
import { NumberTicker } from "../../components/primitives.tsx"
import { BannerAd } from "../../web-ads/index.tsx"
import { CATEGORY_TABS, type Category } from "./data.ts"

type Navigate = (target: SiteTarget) => void

const home = { site: "playcash", path: "" } as const
const cashout = { site: "playcash", path: "cashout" } as const
const vip = { site: "playcash", path: "vip" } as const
const account = { site: "playcash", path: "account" } as const

export function PortalHeader(props: {
  joined: boolean
  balance: number
  rate: number
  query: string
  setQuery: (value: string) => void
  onSearch: () => void
  navigate: Navigate
}) {
  return (
    <header class="pc-header">
      <div class="pc-header-top">
        <button class="pc-brand" onClick={() => props.navigate(home)} aria-label="PlayCash home">
          <span class="pc-coin" aria-hidden="true">
            $
          </span>
          <span class="pc-wordmark">
            Play<span>Cash</span>
            <span class="pc-tm">™</span>
          </span>
        </button>
        <p class="pc-tagline">
          GET PAID TO PLAY
          <span>EST. 2008 · 4,182,003 MEMBERS</span>
        </p>

        <form
          class="pc-search"
          onSubmit={(event) => {
            event.preventDefault()
            props.onSearch()
          }}
        >
          <input
            id="pc-search-input"
            class="pc-search-input"
            type="search"
            placeholder="search games…"
            aria-label="Search games"
            value={props.query}
            onInput={(event) => props.setQuery(event.currentTarget.value)}
            data-testid="pc-search"
          />
          <button class="pc-btn pc-btn-blue pc-btn-sm" type="submit">
            GO
          </button>
        </form>

        <div class="pc-balance" data-testid="pc-balance">
          <span class="pc-balance-label">Your PlayCash</span>
          <strong class="pc-balance-value">
            <NumberTicker value={props.balance} format={formatMoney} />
          </strong>
          <Show
            when={props.joined}
            fallback={
              <button class="pc-btn pc-btn-gold" onClick={() => props.navigate({ site: "playcash", path: "join" })}>
                JOIN FREE
              </button>
            }
          >
            <button class="pc-btn pc-btn-gold" onClick={() => props.navigate(cashout)} data-testid="pc-cashout-link">
              CASH OUT
            </button>
          </Show>
        </div>
      </div>

      <div class="pc-header-links">
        <button class="pc-header-link" onClick={() => props.navigate(vip)} data-testid="pc-vip-link">
          ★ VIP
        </button>
        <button class="pc-header-link" onClick={() => props.navigate(account)} data-testid="pc-account-link">
          My Account
        </button>
        <button class="pc-header-link" onClick={() => props.navigate({ site: "zoomail", path: "" })}>
          ZooMail
        </button>
        <span class="pc-header-note">
          Your tab is earning {formatRate(props.rate)}
          {props.rate <= 0 ? " (play more)" : ""}
        </span>
      </div>
    </header>
  )
}

export function PortalNav(props: { active: Category | null; setTab: (tab: Category) => void; navigate: Navigate }) {
  return (
    <nav class="pc-nav" aria-label="Game categories">
      <For each={CATEGORY_TABS} keyed={(tab) => tab.id}>
        {(tab) => (
          <button
            class={["pc-tab", props.active === tab().id ? "active" : ""]}
            aria-pressed={props.active === tab().id ? "true" : "false"}
            data-testid={`pc-tab-${tab().id}`}
            onClick={() => {
              props.setTab(tab().id)
              props.navigate(tab().id === "paid" ? cashout : home)
            }}
          >
            {tab().label}
            {tab().id === "paid" ? <span class="pc-tab-cash">$</span> : null}
          </button>
        )}
      </For>
      <span class="pc-nav-spacer" />
      <button class="pc-nav-link" onClick={() => props.navigate(home)}>
        Home
      </button>
      <button class="pc-nav-link" onClick={() => props.navigate(vip)}>
        VIP
      </button>
      <button class="pc-nav-link" onClick={() => props.navigate(account)}>
        My Account
      </button>
      <button class="pc-nav-link" onClick={() => props.navigate({ site: "playcash", path: "help" })}>
        Help
      </button>
    </nav>
  )
}

export function LeaderboardBanner() {
  return (
    <div class="pc-leaderboard">
      <BannerAd size="leaderboard" seed={8101} theme="portal" />
    </div>
  )
}

export function MobileBanner() {
  return (
    <div class="pc-mobile-banner">
      <BannerAd size="mobile" seed={8102} theme="portal" />
    </div>
  )
}

export function RectangleBanner() {
  return (
    <div class="pc-ad-slot">
      <BannerAd size="rectangle" seed={8103} theme="portal" />
    </div>
  )
}

export function SkyscraperBanner() {
  return (
    <aside class="pc-sky" aria-label="Sponsored">
      <BannerAd size="skyscraper" seed={8104} theme="portal" />
    </aside>
  )
}

export function TopPlayers(props: { players: readonly RankedPlayer[] }) {
  return (
    <section class="pc-panel pc-top" data-testid="pc-top-players">
      <div class="pc-panel-head">
        <span>Top Players</span>
        <span class="pc-panel-note">this week</span>
      </div>
      <ol class="pc-top-list">
        <For each={props.players} keyed={(player) => player.name}>
          {(player, index) => (
            <li class={player().you ? "you" : ""}>
              <span class="pc-rank">{index() + 1}</span>
              <span class="pc-avatar" style={{ background: avatarColor(player().name) }} aria-hidden="true">
                {initials(player().name)}
              </span>
              <span class="pc-player-name">
                {player().name}
                {player().you ? <em> (you)</em> : null}
              </span>
              <span class="pc-player-amount">{formatMoney(player().weekly)}</span>
            </li>
          )}
        </For>
      </ol>
    </section>
  )
}

export function BadgeStrip(props: { badges: readonly Badge[] }) {
  const earned = () => props.badges.filter((badge) => badge.earned)
  return (
    <section class="pc-badges" data-testid="pc-badges" aria-label="Your achievements">
      <span class="pc-badges-label">You earned:</span>
      <Show
        when={earned().length > 0}
        fallback={<span class="pc-badges-empty">nothing yet — watch one ad to unlock First Blood</span>}
      >
        <span class="pc-badge-row">
          <For each={earned()} keyed={(badge) => badge.id}>
            {(badge) => (
              <span class="pc-badge-chip" title={badge().hint}>
                ★ {badge().name}
              </span>
            )}
          </For>
        </span>
      </Show>
    </section>
  )
}

export function PortalRail(props: { players: readonly RankedPlayer[]; badges: readonly Badge[] }) {
  return (
    <aside class="pc-rail">
      <RectangleBanner />
      <TopPlayers players={props.players} />
      <BadgeStrip badges={props.badges} />
      <section class="pc-panel pc-house-ad">
        <div class="pc-panel-head">
          <span>PlayCash Insider</span>
        </div>
        <p>
          <strong>Why do players love ads?</strong> Each one is a tiny job. Watch it, close it, get paid. It really is
          that simple. <em>(Terms apply. Terms are mostly "keep watching".)</em>
        </p>
      </section>
    </aside>
  )
}

const FOOTER_TEXT_LINKS = [
  "About PlayCash",
  "Advertise With Us",
  "Game Developers",
  "Webmasters",
  "Link to Us",
  "Press Kit",
  "Careers",
  "Safety Center",
  "Parents Guide",
  "RSS Feeds",
  "Mobile Site",
  "Site Map",
  "Terms of Service",
  "Privacy Policy",
  "Refund Policy",
  "Do Not Sell My Data",
  "Report a Bug",
] as const

export function PortalFooter(props: { navigate: Navigate }) {
  return (
    <footer class="pc-footer">
      <div class="pc-footer-links">
        <button class="pc-footer-link" onClick={() => props.navigate(home)}>
          Home
        </button>
        <button class="pc-footer-link" onClick={() => props.navigate(cashout)}>
          Cash Out
        </button>
        <button class="pc-footer-link" onClick={() => props.navigate(vip)}>
          VIP
        </button>
        <button class="pc-footer-link" onClick={() => props.navigate(account)}>
          My Account
        </button>
        <button class="pc-footer-link" onClick={() => props.navigate({ site: "playcash", path: "join" })}>
          Join Free
        </button>
        <For each={FOOTER_TEXT_LINKS}>{(label) => <span class="pc-footer-link">{label}</span>}</For>
      </div>
      <p class="pc-footer-legal">
        © 2008 PlayCash Interactive LLC. All rights reserved. PlayCash is not a bank, a job, or a guarantee of income.
        PlayCash is a website. Ads are served by the OpenBid network. Payouts may be delayed, reduced or replaced with a
        coupon. Do not play while operating heavy machinery or a mortgage.
      </p>
      <p class="pc-footer-best">
        Best viewed in 1024×768 · Made with Flash-like enthusiasm · A proud member of the <span>Honest Ad Bureau</span>{" "}
        (pending)
      </p>
    </footer>
  )
}

export function MembersOnly(props: { navigate: Navigate; eyebrow: string; title: string; copy: string }) {
  return (
    <div class="pc-narrow">
      <PageHeading eyebrow={props.eyebrow} title={props.title} />
      <section class="pc-panel pc-empty">
        <strong>You need a PlayCash account first.</strong>
        <p>{props.copy}</p>
        <button class="pc-btn pc-btn-gold" onClick={() => props.navigate({ site: "playcash", path: "join" })}>
          JOIN PLAYCASH — IT'S FREE
        </button>
      </section>
    </div>
  )
}

export function PageHeading(props: { eyebrow: string; title: string; blurb?: string; aside?: JSX.Element }) {
  return (
    <div class="pc-page-head">
      <div>
        <p class="pc-eyebrow">{props.eyebrow}</p>
        <h1>{props.title}</h1>
        {props.blurb ? <p class="pc-page-blurb">{props.blurb}</p> : null}
      </div>
      {props.aside}
    </div>
  )
}
