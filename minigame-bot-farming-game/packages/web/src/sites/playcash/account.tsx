import { For, Show } from "solid-js"
import type { GameId } from "@farm/sim"
import type { SiteTarget } from "../../shell/types.ts"
import { currentGame, view } from "../../state/game.ts"
import { formatMoney, formatNumber, formatTime } from "../../format.ts"
import {
  avatarColor,
  badgesFor,
  currentVipTier,
  GAME_META,
  initials,
  memberNumber,
  memberSince,
  memberSinceTick,
  playerHandle,
  starGlyphs,
} from "./data.ts"
import { PageHeading, MembersOnly } from "./chrome.tsx"

type Navigate = (target: SiteTarget) => void

export function AccountPage(props: { navigate: Navigate; joined: boolean }) {
  const account = () => view()?.account
  const stats = () => view()?.stats
  const email = () => account()?.email ?? null
  const handle = () => playerHandle(email())
  const badges = () =>
    badgesFor({
      ads: stats()?.adsCompleted ?? 0,
      cash: view()?.cash ?? 0,
      ownedGames: view()?.ownedGames.length ?? 0,
      extension: account()?.extension ?? false,
      siteBalance: view()?.siteBalance ?? 0,
    })
  const bestFor = (id: GameId) => stats()?.bestScores[id] ?? 0
  const watched = () => view()?.devices.filter((device) => device.id !== "personal") ?? []
  const underReview = () => watched().filter((device) => device.suspicion >= 60).length
  const catalogGames = () => {
    view()
    return currentGame()?.catalog.games ?? []
  }

  return (
    <Show
      when={props.joined}
      fallback={
        <MembersOnly
          navigate={props.navigate}
          eyebrow="MEMBERS ONLY"
          title="My PlayCash"
          copy="Join free and this page will fill with numbers about you, which is the whole point of an account page."
        />
      }
    >
      <div class="pc-account">
        <PageHeading
          eyebrow="MY PLAYCASH"
          title={`Hi, ${handle()}.`}
          blurb="Your profile, your numbers, your permanent record of watching ads on purpose."
          aside={
            <span class="pc-standing" data-testid="pc-standing">
              <span class="pc-standing-dot" aria-hidden="true" />
              Account status: Good standing
            </span>
          }
        />

        <div class="pc-account-grid">
          <section class="pc-panel pc-profile-card">
            <div class="pc-profile-top">
              <span class="pc-profile-avatar" style={{ background: avatarColor(handle()) }} aria-hidden="true">
                {initials(handle())}
              </span>
              <div>
                <h2>{handle()}</h2>
                <p class="pc-profile-email">{email() ?? "no email on file"}</p>
                <p class="pc-profile-since">
                  Member since {memberSince(email())} · tick {formatNumber(memberSinceTick(email()))} · #
                  {memberNumber(email())}
                </p>
              </div>
              <span class="pc-vip-badge">{currentVipTier(view()?.ownedUpgrades ?? [])} VIP</span>
            </div>
            <div class="pc-profile-stats">
              <div>
                <span>Lifetime earned</span>
                <strong>{formatMoney(view()?.lifetimeEarnings ?? 0)}</strong>
              </div>
              <div>
                <span>PlayCash balance</span>
                <strong>{formatMoney(view()?.siteBalance ?? 0)}</strong>
              </div>
              <div>
                <span>Ads watched</span>
                <strong>{formatNumber(stats()?.adsCompleted ?? 0)}</strong>
              </div>
              <div>
                <span>Games played</span>
                <strong>{formatNumber(stats()?.sessions ?? 0)}</strong>
              </div>
              <div>
                <span>Time on site</span>
                <strong>{formatTime((view()?.tick ?? 0) / 60)}</strong>
              </div>
              <div>
                <span>Bank</span>
                <strong>{account()?.bankLinked ? "Linked" : account()?.bank ? "Not linked" : "None"}</strong>
              </div>
            </div>
            <div class="pc-profile-actions">
              <button class="pc-btn pc-btn-gold" onClick={() => props.navigate({ site: "playcash", path: "cashout" })}>
                CASH OUT
              </button>
              <button class="pc-btn pc-btn-blue" onClick={() => props.navigate({ site: "playcash", path: "vip" })}>
                VIP PLANS
              </button>
              <button class="pc-btn pc-btn-ghost" onClick={() => props.navigate({ site: "playcash", path: "" })}>
                BACK TO THE ARCADE
              </button>
            </div>
          </section>

          <aside class="pc-account-side">
            <section class="pc-panel">
              <div class="pc-panel-head">
                <span>Trust &amp; Safety notes</span>
              </div>
              <p class="pc-small">
                {underReview() > 0
                  ? `${underReview()} linked tab${underReview() === 1 ? " is" : "s are"} under review. Ease off the robotic rhythm.`
                  : watched().length > 0
                    ? `${watched().length} linked tab${watched().length === 1 ? "" : "s"} in good standing. Nobody has noticed anything. Yet.`
                    : "No linked instances yet. You are, so far, a completely normal player."}
              </p>
              <p class="pc-small">
                {account()?.extension
                  ? "AutoTap is installed. The network is watching your tabs with great interest."
                  : "No automation detected. Enjoy it while it lasts."}
              </p>
            </section>

            <section class="pc-panel">
              <div class="pc-panel-head">
                <span>Badges</span>
                <span class="pc-panel-note">
                  {badges().filter((badge) => badge.earned).length}/{badges().length}
                </span>
              </div>
              <ul class="pc-badge-list">
                <For each={badges()} keyed={(badge) => badge.id}>
                  {(row) => {
                    const badge = row()
                    return (
                      <li class={badge.earned ? "earned" : "locked"}>
                        <span class="pc-badge-medal" aria-hidden="true">
                          ★
                        </span>
                        <span>
                          <strong>{badge.name}</strong>
                          <em>{badge.earned ? "Earned" : badge.hint}</em>
                        </span>
                      </li>
                    )
                  }}
                </For>
              </ul>
            </section>
          </aside>
        </div>

        <section class="pc-panel">
          <div class="pc-panel-head">
            <span>Best scores</span>
            <span class="pc-panel-note">personal best per owned game</span>
          </div>
          <ul class="pc-best-list">
            <For each={catalogGames()} keyed={(game) => game.id}>
              {(row) => {
                const game = row()
                const owned = () => view()?.ownedGames.includes(game.id) ?? false
                const rating = () => GAME_META[game.id].rating
                return (
                  <li class={owned() ? "" : "locked"}>
                    <span class="pc-best-name">{game.name}</span>
                    <span class="pc-best-stars" aria-label={`${rating()} out of 5`}>
                      <span aria-hidden="true">{starGlyphs(rating())}</span>
                    </span>
                    <span class="pc-best-score">{owned() ? `${formatNumber(bestFor(game.id))} pts` : "not owned"}</span>
                    <button
                      class="pc-btn pc-btn-blue pc-btn-sm"
                      onClick={() => props.navigate({ site: "playcash", path: `game/${game.id}` })}
                    >
                      {owned() ? "PLAY" : `UNLOCK ${formatMoney(game.price)}`}
                    </button>
                  </li>
                )
              }}
            </For>
          </ul>
        </section>
      </div>
    </Show>
  )
}
