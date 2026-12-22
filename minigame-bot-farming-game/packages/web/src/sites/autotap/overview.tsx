import { For, Show } from "solid-js"
import type { Catalog, GameView } from "@farm/sim"
import { Icon } from "../../components/icons.tsx"
import { formatMoney, formatNumber, formatPercent, formatRate, formatTime, pluralize } from "../../format.ts"
import { activity, currentGame, view } from "../../state/game.ts"
import { Kpi, Sparkline } from "./bits.tsx"

interface Step {
  readonly id: string
  readonly title: string
  readonly detail: string
  readonly done: boolean
  readonly action: string
  readonly run: () => void
}

interface OverviewProps {
  readonly go: (path: string) => void
  readonly openShop: (path?: string) => void
  readonly openPlayCash: () => void
}

function stepsFor(data: GameView, catalog: Catalog | undefined, props: OverviewProps): Step[] {
  const instances = data.devices.filter((device) => device.id !== "personal")
  const functions = catalog?.upgrades.filter((upgrade) => upgrade.category === "function") ?? []
  return [
    {
      id: "function",
      title: "Install a function",
      detail: "Give every instance something to see with.",
      done: functions.some((upgrade) => data.ownedUpgrades.includes(upgrade.id)),
      action: "Open the shop",
      run: () => props.openShop("functions"),
    },
    {
      id: "script",
      title: "Deploy the starter script",
      detail: "Automation is a script pointed at a tab.",
      done: instances.some((device) => device.programId !== null),
      action: "Open scripts",
      run: () => props.go("scripts"),
    },
    {
      id: "instance",
      title: "Buy a second instance",
      detail: "One tab is a hobby. Two is a business.",
      done: instances.length >= 2,
      action: "Buy an instance",
      run: () => props.openShop("hardware"),
    },
    {
      id: "game",
      title: "Unlock a second game",
      detail: "More games pay more per ad. Allegedly.",
      done: data.ownedGames.length >= 2,
      action: "Open PlayCash",
      run: props.openPlayCash,
    },
  ]
}

export function Overview(props: OverviewProps) {
  const data = () => view()
  const steps = () => {
    const current = data()
    return current ? stepsFor(current, currentGame()?.catalog, props) : []
  }
  const doneCount = () => steps().filter((step) => step.done).length
  const invalidRate = () => {
    const stats = data()?.stats
    if (!stats) return 0
    return stats.adsRejected / Math.max(1, stats.adsRejected + stats.adsCompleted)
  }
  const instances = () => data()?.devices.filter((device) => device.id !== "personal") ?? []
  const online = () => instances().filter((device) => device.status !== "off" && device.status !== "flagged").length
  const revenueTotal = () => (data()?.revenueHistory ?? []).reduce((sum, value) => sum + value, 0)
  const bestScore = () => Math.max(0, ...(data()?.devices.map((device) => device.best) ?? [0]))
  const network = () => {
    const owned = data()?.ownedUpgrades ?? []
    if (owned.includes("network.prime")) return "PlayCash VIP Gold"
    if (owned.includes("network.plus")) return "PlayCash VIP Silver"
    return "OpenBid"
  }

  return (
    <Show when={data()}>
      {(current) => (
        <div class="at-page" data-testid="autotap-overview">
          <header class="at-page-head">
            <div>
              <p class="at-eyebrow">Audience automation</p>
              <h1>Good morning, operator.</h1>
              <p class="at-sub">Your instances are generating wholesome, fully organic engagement.</p>
            </div>
            <div class="at-head-actions">
              <button class="at-btn" onClick={() => props.openShop("functions")} data-testid="autotap-get-functions">
                <Icon name="store" size={15} /> Get more functions →
              </button>
              <button
                class="at-btn at-btn-primary"
                onClick={() => props.go("instances")}
                data-testid="autotap-open-instances"
              >
                <Icon name="devices" size={15} /> Instances
              </button>
            </div>
          </header>

          <section class="at-kpi-grid">
            <Kpi
              label="Bank"
              value={formatMoney(current().cash)}
              hint="Available to reinvest"
              icon="spark"
              tone="accent"
              testid="autotap-kpi-bank"
            />
            <Kpi
              label="PlayCash"
              value={formatMoney(current().siteBalance)}
              hint="Needs a cash out"
              icon="store"
              testid="autotap-kpi-playcash"
            />
            <Kpi
              label="Earnings"
              value={formatRate(current().earningsPerMinute)}
              hint="Trailing 60 seconds"
              icon="grid"
              tone="good"
              testid="autotap-kpi-rate"
            />
            <Kpi
              label="Ads served"
              value={formatNumber(current().stats.adsCompleted)}
              hint={pluralize(current().stats.sessions, "session")}
              icon="check"
              testid="autotap-kpi-ads"
            />
            <Kpi
              label="Invalid traffic"
              value={formatPercent(invalidRate())}
              hint={`${formatNumber(current().stats.adsRejected)} rejected`}
              icon="alert"
              tone={invalidRate() > 0.2 ? "bad" : "warn"}
              testid="autotap-kpi-invalid"
            />
            <Kpi
              label="Instances online"
              value={`${online()}/${current().rackSlots}`}
              hint={`${pluralize(instances().length, "instance")} purchased`}
              icon="devices"
              testid="autotap-kpi-online"
            />
          </section>

          <div class="at-overview-grid">
            <section class="at-card at-card-revenue">
              <div class="at-card-head">
                <div>
                  <h2>Revenue</h2>
                  <p class="at-muted">Last 10 minutes · {formatMoney(revenueTotal())}</p>
                </div>
                <span class="at-badge at-badge-good">
                  <Icon name="spark" size={12} /> {formatRate(current().earningsPerMinute)}
                </span>
              </div>
              <Sparkline values={current().revenueHistory} height={96} />
              <div class="at-revenue-foot">
                <span>Lifetime {formatMoney(current().lifetimeEarnings)}</span>
                <span>Best score {formatNumber(bestScore())}</span>
                <span>Network {network()}</span>
                <span>IP capacity {current().ipCapacity}</span>
              </div>
            </section>

            <section class="at-card at-card-checklist" data-testid="autotap-checklist">
              <div class="at-card-head">
                <div>
                  <h2>Setup checklist</h2>
                  <p class="at-muted">
                    {doneCount()} of {steps().length} complete
                  </p>
                </div>
                <span class="at-checklist-count">
                  {doneCount()}/{steps().length}
                </span>
              </div>
              <div class="at-progress" aria-hidden="true">
                <span style={{ width: `${(doneCount() / Math.max(1, steps().length)) * 100}%` }} />
              </div>
              <ul class="at-checklist">
                <For each={steps()} keyed={(step) => step.id}>
                  {(step) => (
                    <li class={step().done ? "done" : ""}>
                      <span class="at-check-dot">{step().done ? <Icon name="check" size={11} /> : null}</span>
                      <div class="at-check-copy">
                        <strong>{step().title}</strong>
                        <span>{step().detail}</span>
                      </div>
                      {step().done ? (
                        <span class="at-check-done">Done</span>
                      ) : (
                        <button
                          class="at-btn at-btn-tiny"
                          onClick={step().run}
                          data-testid={`autotap-step-${step().id}`}
                        >
                          {step().action}
                        </button>
                      )}
                    </li>
                  )}
                </For>
              </ul>
            </section>

            <section class="at-card at-card-activity">
              <div class="at-card-head">
                <div>
                  <h2>Activity</h2>
                  <p class="at-muted">What the network sees</p>
                </div>
                <span class="at-live-dot" />
              </div>
              <ul class="at-activity" data-testid="autotap-activity">
                {activity().length === 0 ? (
                  <li class="at-empty">Nothing yet. Your instances are being suspiciously quiet.</li>
                ) : null}
                <For each={activity()} keyed={(item) => item.id}>
                  {(item) => (
                    <li class={item().kind}>
                      <span class="at-activity-dot" />
                      <span class="at-activity-text">{item().text}</span>
                      <span class="at-activity-time">{formatTime(item().tick / 60)}</span>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          </div>
        </div>
      )}
    </Show>
  )
}
