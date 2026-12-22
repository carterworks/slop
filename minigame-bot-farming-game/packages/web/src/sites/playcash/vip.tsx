import { createSignal, For, Show } from "solid-js"
import type { UpgradeDef } from "@farm/sim"
import type { SiteTarget } from "../../shell/types.ts"
import { currentGame, dispatch, view } from "../../state/game.ts"
import { formatMoney } from "../../format.ts"
import { currentVipTier, vipTierFor } from "./data.ts"
import { PageHeading, MembersOnly } from "./chrome.tsx"

type Navigate = (target: SiteTarget) => void

export function VipPage(props: { navigate: Navigate; joined: boolean }) {
  const [error, setError] = createSignal<string | null>(null)
  const [flash, setFlash] = createSignal<string | null>(null)

  const tiers = () => {
    view()
    return (currentGame()?.catalog.upgrades ?? []).filter((upgrade) => upgrade.category === "vip")
  }
  const ownedUpgrades = () => view()?.ownedUpgrades ?? []
  const balance = () => view()?.siteBalance ?? 0
  const tier = () => currentVipTier(ownedUpgrades())
  const missingRequirement = (upgrade: UpgradeDef) =>
    upgrade.requires.find((required) => !ownedUpgrades().includes(required)) ?? null
  const requirementName = (id: string) =>
    currentGame()?.catalog.upgrades.find((upgrade) => upgrade.id === id)?.name ?? id

  const buy = (upgrade: UpgradeDef) => {
    const result = dispatch({ type: "buyUpgrade", upgrade: upgrade.id })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setFlash(`${upgrade.name} activated. Your ads are now worth more money.`)
  }

  return (
    <Show
      when={props.joined}
      fallback={
        <MembersOnly
          navigate={props.navigate}
          eyebrow="PLAYCASH VIP"
          title="VIP members earn more."
          copy="Join free first, then decide how much of a VIP you would like to be."
        />
      }
    >
      <div class="pc-vip-page">
        <PageHeading
          eyebrow="PLAYCASH VIP · SAME ADS, MORE MONEY"
          title="VIP members earn more per ad."
          blurb="You are already watching the ads. VIP simply pays you more for the same amount of your life. The network also checks you more closely, because it cares."
          aside={
            <div class="pc-tier-chip" data-testid="pc-vip-tier">
              <span>Your tier</span>
              <strong>{tier()}</strong>
            </div>
          }
        />

        <Show when={flash()}>
          {(message) => (
            <output class="pc-flash" data-testid="pc-vip-flash">
              {message()}
            </output>
          )}
        </Show>
        <Show when={error()}>
          {(message) => (
            <p class="pc-form-error" role="alert">
              {message()}
            </p>
          )}
        </Show>

        <div class="pc-tier-grid">
          <For each={tiers()} keyed={(upgrade) => upgrade.id}>
            {(row) => {
              const upgrade = row()
              const info = vipTierFor(upgrade)
              const owned = () => ownedUpgrades().includes(upgrade.id)
              const missing = () => missingRequirement(upgrade)
              const canBuy = () => !owned() && missing() === null && balance() >= upgrade.price
              return (
                <section
                  class={["pc-panel", "pc-tier", info?.tier === "Gold" ? "gold" : "silver", owned() ? "owned" : ""]}
                  data-testid={`pc-tier-${upgrade.id}`}
                >
                  <div class="pc-tier-head">
                    <div>
                      <p class="pc-tier-kicker">{info?.tier === "Gold" ? "★★★ BEST VALUE ★★★" : "★ MOST POPULAR ★"}</p>
                      <h2>{info?.tier ?? upgrade.name} VIP</h2>
                      <p class="pc-tier-sub">{upgrade.blurb}</p>
                    </div>
                    <div class="pc-tier-price">
                      <strong>{formatMoney(upgrade.price)}</strong>
                      <span>one time · PlayCash credits</span>
                    </div>
                  </div>

                  <ul class="pc-perk-list">
                    <For each={info?.perks ?? [upgrade.blurb]}>
                      {(perk) => (
                        <li class="pc-perk">
                          <span class="pc-perk-check" aria-hidden="true">
                            ✔
                          </span>
                          <span>{perk}</span>
                        </li>
                      )}
                    </For>
                    <li class="pc-perk muted">
                      <span class="pc-perk-check" aria-hidden="true">
                        !
                      </span>
                      <span>{info?.strictness ?? "1×"} stricter fraud checks — real humans get flagged less.</span>
                    </li>
                  </ul>

                  <div class="pc-tier-compare" aria-hidden="true">
                    <span>
                      <em>FREE</em>1×
                    </span>
                    <span>
                      <em>SILVER</em>1.6×
                    </span>
                    <span class={info?.tier === "Gold" ? "on" : ""}>
                      <em>GOLD</em>3×
                    </span>
                  </div>

                  <div class="pc-tier-foot">
                    <Show
                      when={!owned()}
                      fallback={
                        <span class="pc-tier-active" data-testid={`pc-tier-active-${upgrade.id}`}>
                          ✔ ACTIVE ON YOUR ACCOUNT
                        </span>
                      }
                    >
                      <Show when={missing()}>
                        {(required) => <p class="pc-tier-requires">Requires {requirementName(required())} first.</p>}
                      </Show>
                      <button
                        class="pc-btn pc-btn-gold pc-btn-big"
                        onClick={() => buy(upgrade)}
                        disabled={!canBuy()}
                        data-testid={`pc-buy-${upgrade.id}`}
                      >
                        {missing()
                          ? `REQUIRES ${requirementName(missing()!).toUpperCase()}`
                          : balance() < upgrade.price
                            ? `NEED ${formatMoney(upgrade.price - balance())} MORE`
                            : `UPGRADE TO ${info?.tier?.toUpperCase() ?? "VIP"}`}
                      </button>
                    </Show>
                    <p class="pc-tier-balance">You have {formatMoney(balance())} in PlayCash credits.</p>
                  </div>
                </section>
              )
            }}
          </For>
        </div>

        <section class="pc-panel pc-vip-faq">
          <div class="pc-panel-head">
            <span>VIP questions, answered honestly-ish</span>
          </div>
          <div class="pc-vip-faq-grid">
            <div>
              <strong>Does VIP make ads shorter?</strong>
              <p>No. It makes them worth more. Nobody said this was a good deal, only a better one.</p>
            </div>
            <div>
              <strong>Can I cancel?</strong>
              <p>The upgrade is permanent, like a tattoo, except it is a line of code in a fake browser game.</p>
            </div>
            <div>
              <strong>Why stricter fraud checks?</strong>
              <p>Premium advertisers want premium audiences. If your play looks robotic, VIP notices faster.</p>
            </div>
            <div>
              <strong>What about Gold?</strong>
              <p>Gold pays 3× and requires Silver. It is the same ads, but the algorithm respects you now.</p>
            </div>
          </div>
          <p class="pc-fineprint-line">
            VIP is paid from your PlayCash balance, the same balance ads pay into. Cashing out first is not required,
            and would be financially responsible, which is why it is discouraged.
          </p>
        </section>
      </div>
    </Show>
  )
}
