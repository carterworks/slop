import { createMemo, createSignal, For, Show } from "solid-js"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog"
import type { Catalog, Command, DeviceModel, DeviceView, GameView, UpgradeDef } from "@farm/sim"
import type { SiteProps } from "../../shell/types.ts"
import { BannerAd } from "../../web-ads/index.tsx"
import { formatMoney } from "../../format.ts"
import { currentGame, dispatch, view } from "../../state/game.ts"
import { burnerCost, purchaseGate } from "./pricing.ts"
import {
  AUTOTAP_ART,
  PERMISSIONS,
  PGP_BLOCK,
  REVIEWS,
  RULE,
  SECTION_BLURB,
  SECTION_LABEL,
  SECTION_ORDER,
  TAGLINE,
  THIN,
  TRUST_BADGES,
  VENDOR,
  VENDOR_NOTES,
  type ShopSection,
} from "./copy.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./shop.css"

type ShopRoute = "home" | "market" | ShopSection

function routeOf(path: string): ShopRoute {
  const clean = path
    .split("?")[0]!
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase()
  if (clean === "market") return "market"
  return SECTION_ORDER.find((entry) => entry === clean) ?? "home"
}

interface ShopHandlers {
  readonly data: GameView
  readonly catalog: Catalog
  readonly buy: (id: string, command: Command) => void
  readonly errors: Record<string, string>
  readonly installed: boolean
  readonly instances: number
  readonly slots: number
  readonly openDashboard: () => void
}

function UpgradeCard(props: { upgrade: UpgradeDef; shop: ShopHandlers }) {
  const owned = () => props.shop.data.ownedUpgrades.includes(props.upgrade.id)
  const gate = createMemo(() => {
    const missingId = props.upgrade.requires.find((requirement) => !props.shop.data.ownedUpgrades.includes(requirement))
    const missingName =
      missingId === undefined
        ? null
        : (props.shop.catalog.upgrades.find((candidate) => candidate.id === missingId)?.name ?? missingId)
    return purchaseGate({
      owned: owned(),
      missingRequirement: missingName,
      blocked: null,
      price: props.upgrade.price,
      balance: props.shop.data.cash,
    })
  })
  const meta = () => {
    if (props.upgrade.category === "plan") return "concurrent instances · permanent"
    if (props.upgrade.category === "script") return "script engine · permanent"
    if (props.upgrade.category === "proxy") return "ip capacity · permanent"
    return "global function · applies to every instance"
  }

  return (
    <article class="shop-card" data-testid={`shop-item-${props.upgrade.id}`}>
      <div class="shop-card-top">
        <h3>{props.upgrade.name}</h3>
        <span class="shop-price">{formatMoney(props.upgrade.price)}</span>
      </div>
      <p class="shop-blurb">{props.upgrade.blurb}</p>
      <p class="shop-note">&gt; {VENDOR_NOTES[props.upgrade.id] ?? "works. probably. no refunds."}</p>
      <div class="shop-card-foot">
        <span class="shop-meta">{meta()}</span>
        <button
          class="shop-buy"
          disabled={!gate().enabled}
          onClick={() => props.shop.buy(props.upgrade.id, { type: "buyUpgrade", upgrade: props.upgrade.id })}
          data-testid={`shop-buy-${props.upgrade.id}`}
        >
          {gate().label}
        </button>
      </div>
      <Show when={props.shop.errors[props.upgrade.id]}>{(message) => <p class="shop-error">!! {message()}</p>}</Show>
    </article>
  )
}

function DeviceCard(props: { model: DeviceModel; shop: ShopHandlers }) {
  const gate = createMemo(() =>
    purchaseGate({
      owned: false,
      missingRequirement: null,
      blocked: !props.shop.installed
        ? "install autotap first"
        : props.shop.instances >= props.shop.slots
          ? `plan full (${props.shop.slots})`
          : null,
      price: props.model.price,
      balance: props.shop.data.cash,
    }),
  )
  return (
    <article class="shop-card" data-testid={`shop-item-${props.model.id}`}>
      <div class="shop-card-top">
        <h3>{props.model.name}</h3>
        <span class="shop-price">{formatMoney(props.model.price)}</span>
      </div>
      <p class="shop-blurb">{props.model.blurb}</p>
      <p class="shop-note">&gt; {VENDOR_NOTES[props.model.id] ?? "a tab. it earns."}</p>
      <div class="shop-stats">
        <span>
          <strong>{props.model.pollHz}</strong> looks/s
        </span>
        <span>
          <strong>{props.model.cpuMs}</strong> ms brain
        </span>
        <span>runs while u sleep</span>
      </div>
      <div class="shop-card-foot">
        <span class="shop-meta">instance · background · never seen</span>
        <button
          class="shop-buy"
          disabled={!gate().enabled}
          onClick={() => props.shop.buy(props.model.id, { type: "buyDevice", model: props.model.id })}
          data-testid={`shop-buy-${props.model.id}`}
        >
          {gate().label}
        </button>
      </div>
      <Show when={props.shop.errors[props.model.id]}>{(message) => <p class="shop-error">!! {message()}</p>}</Show>
    </article>
  )
}

function IdentityCard(props: { device: DeviceView; price: number; shop: ShopHandlers }) {
  const gate = createMemo(() =>
    purchaseGate({
      owned: false,
      missingRequirement: null,
      blocked: props.device.resetTicksLeft > 0 ? "resetting…" : null,
      price: props.price,
      balance: props.shop.data.cash,
    }),
  )
  return (
    <article class="shop-card shop-card-identity" data-testid={`shop-item-identity-${props.device.id}`}>
      <div class="shop-card-top">
        <h3>Fresh identity for {props.device.name}</h3>
        <span class="shop-price">{formatMoney(props.price)}</span>
      </div>
      <p class="shop-blurb">
        {props.device.model} · suspicion {Math.round(props.device.suspicion)}/100 · account suspended
      </p>
      <p class="shop-note">&gt; new name, new face, new you. takes 30s. no questions (we ask no questions).</p>
      <div class="shop-card-foot">
        <span class="shop-meta">burner identity · one-time</span>
        <button
          class="shop-buy"
          disabled={!gate().enabled}
          onClick={() => props.shop.buy(props.device.id, { type: "resetDevice", deviceId: props.device.id })}
          data-testid={`shop-identity-${props.device.id}`}
        >
          {gate().label}
        </button>
      </div>
      <Show when={props.shop.errors[props.device.id]}>{(message) => <p class="shop-error">!! {message()}</p>}</Show>
    </article>
  )
}

function Section(props: { section: ShopSection; shop: ShopHandlers }) {
  const upgrades = (category: UpgradeDef["category"]) =>
    props.shop.catalog.upgrades.filter((upgrade) => upgrade.category === category)
  const flagged = () =>
    props.shop.data.devices.filter(
      (device) => device.id !== "personal" && (device.status === "flagged" || device.suspicion >= 100),
    )
  const identityPrice = (device: DeviceView) =>
    burnerCost(props.shop.catalog.devices.find((model) => model.id === device.model)?.price ?? 0)

  return (
    <section class="shop-section" data-testid={`shop-section-${props.section}`}>
      <div class="shop-section-head">
        <h2>[ {SECTION_LABEL[props.section]} ]</h2>
        <span class="shop-section-count">{THIN}</span>
      </div>
      <p class="shop-section-blurb">{SECTION_BLURB[props.section]}</p>
      <div class="shop-grid">
        <Show when={props.section === "hardware"}>
          <For each={props.shop.catalog.devices.filter((model) => model.purchasable)}>
            {(model) => <DeviceCard model={model} shop={props.shop} />}
          </For>
        </Show>
        <Show when={props.section === "functions"}>
          <For each={upgrades("function")}>{(upgrade) => <UpgradeCard upgrade={upgrade} shop={props.shop} />}</For>
        </Show>
        <Show when={props.section === "plans"}>
          <For each={upgrades("plan")}>{(upgrade) => <UpgradeCard upgrade={upgrade} shop={props.shop} />}</For>
        </Show>
        <Show when={props.section === "scripts"}>
          <For each={upgrades("script")}>{(upgrade) => <UpgradeCard upgrade={upgrade} shop={props.shop} />}</For>
        </Show>
        <Show when={props.section === "proxies"}>
          <For each={upgrades("proxy")}>{(upgrade) => <UpgradeCard upgrade={upgrade} shop={props.shop} />}</For>
        </Show>
        <Show when={props.section === "identities"}>
          <Show
            when={flagged().length > 0}
            fallback={
              <p class="shop-empty">no suspended accounts. nice. suspicious. come back when something is on fire.</p>
            }
          >
            <For each={flagged()}>
              {(device) => <IdentityCard device={device} price={identityPrice(device)} shop={props.shop} />}
            </For>
          </Show>
        </Show>
      </div>
    </section>
  )
}

function Header(props: { route: ShopRoute; go: (route: ShopRoute) => void; shop: ShopHandlers }) {
  const entries: readonly { id: ShopRoute; label: string }[] = [
    { id: "home", label: "home" },
    { id: "market", label: "market" },
    ...SECTION_ORDER.map((section) => ({ id: section as ShopRoute, label: SECTION_LABEL[section] })),
  ]
  return (
    <header class="shop-head">
      <div class="shop-head-art">
        <pre class="shop-art" aria-hidden="true">
          {AUTOTAP_ART}
        </pre>
        <span class="shop-cursor" aria-hidden="true">
          _
        </span>
      </div>
      <div class="shop-head-side">
        <p class="shop-status">
          onion v3 · <span class="shop-ok">connected</span> · 1 hop · <span class="shop-dim">no logs*</span>
        </p>
        <p class="shop-status" data-testid="shop-wallet">
          wallet: <strong>{formatMoney(props.shop.data.cash)}</strong> <span class="shop-dim">(fiat, ew)</span>
        </p>
        <p class="shop-status">
          escrow <span class="shop-ok">✓</span> · pgp <span class="shop-ok">✓</span> · refunds{" "}
          <span class="shop-bad">✗</span>
        </p>
      </div>
      <nav class="shop-nav" aria-label="Shop sections">
        <For each={entries}>
          {(entry) => (
            <button
              class={["shop-nav-item", { active: props.route === entry.id }]}
              onClick={() => props.go(entry.id)}
              data-testid={`shop-nav-${entry.id}`}
              aria-current={props.route === entry.id ? "page" : undefined}
            >
              [{entry.label}]
            </button>
          )}
        </For>
      </nav>
    </header>
  )
}

function Landing(props: { shop: ShopHandlers; install: () => void; go: (route: ShopRoute) => void }) {
  return (
    <div class="shop-landing" data-testid="shop-home">
      <section class="shop-hero">
        <p class="shop-kicker">// featured listing · verified vendor · do not share</p>
        <h1>
          AutoTap Pro <span class="shop-ver">v6.6.6</span>
          <span class="shop-free"> — FREE TRIAL</span>
        </h1>
        <For each={TAGLINE}>{(line) => <p class="shop-pitch">{line}</p>}</For>
        <ul class="shop-bullets">
          <li>reads ur screen (all of it)</li>
          <li>clicks for u (as u)</li>
          <li>runs while u sleep / work / exist</li>
          <li>no refunds no logs*</li>
        </ul>
        <div class="shop-hero-actions">
          <Show
            when={!props.shop.installed}
            fallback={
              <>
                <span class="shop-owned">INSTALLED ✓</span>
                <button class="shop-btn" onClick={props.shop.openDashboard} data-testid="shop-open-dashboard">
                  open dashboard
                </button>
                <button class="shop-btn" onClick={() => props.go("market")} data-testid="shop-browse">
                  browse market
                </button>
              </>
            }
          >
            <button class="shop-install" onClick={props.install} data-testid="shop-install">
              [ install — $0.00 ]
            </button>
            <span class="shop-dim">free trial. forever. we make money elsewhere.</span>
          </Show>
        </div>
        <p class="shop-footnote">*some logs. u are the log.</p>
        <div class="shop-trust">
          <For each={TRUST_BADGES}>{(badge) => <span class="shop-badge">{badge}</span>}</For>
        </div>
      </section>

      <aside class="shop-aside">
        <section class="shop-panel shop-vendor">
          <p class="shop-kicker">// vendor</p>
          <p class="shop-vendor-handle">{VENDOR.handle}</p>
          <p class="shop-vendor-stars">
            {VENDOR.stars} <span class="shop-dim">({VENDOR.sales})</span>
          </p>
          <ul class="shop-vendor-list">
            <li>{VENDOR.joined}</li>
            <li>{VENDOR.positive}</li>
            <li>{VENDOR.response}</li>
            <li>accepts: bank transfer, vibes</li>
          </ul>
        </section>

        <section class="shop-panel shop-pgp">
          <p class="shop-kicker">// verify us (optional) (it will not help)</p>
          <pre>{PGP_BLOCK}</pre>
        </section>

        <div class="shop-banner shop-banner-rect">
          <BannerAd size="rectangle" seed={6612} theme="darkweb" />
        </div>
      </aside>

      <section class="shop-reviews" data-testid="shop-reviews">
        <div class="shop-section-head">
          <h2>[ reviews ]</h2>
          <span class="shop-section-count">4.6/5 from 341 reviews (we deleted the bad ones)</span>
        </div>
        <For each={REVIEWS}>
          {(review) => (
            <article class="shop-review">
              <div class="shop-review-head">
                <strong>{review.user}</strong>
                <span class="shop-stars">{review.stars}</span>
                <span class="shop-dim">{review.when}</span>
              </div>
              <p>{review.body}</p>
              <p class="shop-helpful">{review.helpful}</p>
            </article>
          )}
        </For>
        <p class="shop-footnote">
          reviews are sorted by helpfulness, which is a word we define.{" "}
          <button class="shop-link" onClick={() => props.go("market")}>
            see all listings →
          </button>
        </p>
      </section>
    </div>
  )
}

function PermissionDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onInstall: () => void
  error: string | null
}) {
  return (
    <AlertDialog open={props.open} onOpenChange={props.onOpenChange}>
      <AlertDialogBackdrop class="shop-perm-backdrop" />
      <AlertDialogContent class="shop-perm" data-testid="shop-permission-dialog">
        <div class="shop-perm-origin">
          <span class="shop-perm-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
              <path d="M4 8h4V4h4v4h4V4h4v8h-4v4h4v4h-4v-4h-4v4H8v-4h4v-4H8v4H4z" fill="currentColor" opacity="0.85" />
            </svg>
          </span>
          <span>
            <strong>autotap.onion</strong>
            <small>wants to add an extension</small>
          </span>
        </div>
        <AlertDialogTitle class="shop-perm-title">AutoTap Pro wants to:</AlertDialogTitle>
        <AlertDialogDescription class="shop-perm-copy">
          This extension will be able to do the following on all sites you visit:
        </AlertDialogDescription>
        <ul class="shop-perm-list">
          <For each={PERMISSIONS}>
            {(permission) => (
              <li>
                <span class="shop-perm-check" aria-hidden="true">
                  ✓
                </span>
                {permission}
              </li>
            )}
          </For>
        </ul>
        <label class="shop-perm-remember">
          <input type="checkbox" checked disabled /> Remember my decision (we will)
        </label>
        <Show when={props.error}>{(message) => <p class="shop-perm-error">{message()}</p>}</Show>
        <div class="shop-perm-actions">
          <AlertDialogClose class="shop-perm-btn">Block</AlertDialogClose>
          <button class="shop-perm-btn shop-perm-add" onClick={props.onInstall} data-testid="shop-permission-add">
            Add extension
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function ShopSite(props: SiteProps) {
  const route = createMemo(() => routeOf(props.path))
  const data = () => view()
  const [permissionOpen, setPermissionOpen] = createSignal(false)
  const [installError, setInstallError] = createSignal<string | null>(null)
  const [errors, setErrors] = createSignal<Record<string, string>>({})

  const go = (next: ShopRoute) => props.navigate({ site: "autotap-shop", path: next === "home" ? "" : next })

  const buy = (id: string, command: Command) => {
    const result = dispatch(command)
    setErrors((current) => {
      const next = { ...current }
      if (result.ok) delete next[id]
      else next[id] = result.error
      return next
    })
  }

  const shop = createMemo<ShopHandlers | null>(() => {
    const current = data()
    const catalog = currentGame()?.catalog
    if (!current || !catalog) return null
    const instances = current.devices.filter((device) => device.id !== "personal").length
    return {
      data: current,
      catalog,
      buy,
      errors: errors(),
      installed: current.account.extension,
      instances,
      slots: current.rackSlots,
      openDashboard: () => props.openTab({ site: "autotap" }),
    }
  })

  const install = () => {
    const result = dispatch({ type: "installExtension" })
    if (!result.ok) {
      setInstallError(result.error)
      return
    }
    setInstallError(null)
    setPermissionOpen(false)
  }

  return (
    <div class="site-autotap-shop" data-testid="site-autotap-shop">
      <Show when={shop()} fallback={<p class="shop-empty">connecting to the onion…</p>}>
        {(current) => (
          <>
            <Header route={route()} go={go} shop={current()} />
            <div class="shop-banner shop-banner-top">
              <BannerAd size="leaderboard" seed={6606} theme="darkweb" />
            </div>
            <div class="shop-banner shop-banner-mobile">
              <BannerAd size="mobile" seed={6607} theme="darkweb" />
            </div>
            <main class="shop-body">
              <Show when={route() === "home"}>
                <Landing shop={current()} install={() => setPermissionOpen(true)} go={go} />
              </Show>
              <Show when={route() === "market"}>
                <div class="shop-market-head">
                  <h1>the market</h1>
                  <p class="shop-dim">everything u need to look like people. no refunds no logs*.</p>
                  <p class="shop-rule" aria-hidden="true">
                    {RULE}
                  </p>
                </div>
                <For each={SECTION_ORDER}>{(section) => <Section section={section} shop={current()} />}</For>
              </Show>
              <Show when={route() !== "home" && route() !== "market"}>
                <Section section={route() as ShopSection} shop={current()} />
              </Show>
            </main>
            <footer class="shop-foot">
              <p class="shop-rule" aria-hidden="true">
                {RULE}
              </p>
              <p>
                autotap.onion · onion v3 · no refunds no logs* · escrow held by a guy · disputes resolved by not having
                them
              </p>
              <p class="shop-dim">
                *some logs. u are the log. by using this site u agree to the terms, which are these words, now.
              </p>
            </footer>
            <PermissionDialog
              open={permissionOpen()}
              onOpenChange={setPermissionOpen}
              onInstall={install}
              error={installError()}
            />
          </>
        )}
      </Show>
    </div>
  )
}
