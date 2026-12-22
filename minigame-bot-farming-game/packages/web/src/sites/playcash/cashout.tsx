import { createSignal, For, Show } from "solid-js"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/solid/dialog"
import type { SiteTarget } from "../../shell/types.ts"
import { dispatch, view } from "../../state/game.ts"
import { formatMoney, formatTime } from "../../format.ts"
import { BANKS, cashOutBreakdown } from "./data.ts"
import { PageHeading, MembersOnly } from "./chrome.tsx"

type Navigate = (target: SiteTarget) => void

const MIN_CASH_OUT = 2

export function CashOutPage(props: { navigate: Navigate; openTab: (target: SiteTarget) => void; joined: boolean }) {
  const [amount, setAmount] = createSignal("")
  const [error, setError] = createSignal<string | null>(null)
  const [flash, setFlash] = createSignal<string | null>(null)
  const [dialogOpen, setDialogOpen] = createSignal(false)
  const [choice, setChoice] = createSignal<string>("neighborly")

  const balance = () => view()?.siteBalance ?? 0
  const linked = () => view()?.account.bankLinked ?? false
  const bank = () => view()?.account.bank ?? null
  const pending = () => view()?.pendingCashOuts ?? []
  const transactions = () =>
    (view()?.transactions ?? [])
      .filter((row) => row.account === "site")
      .slice(-8)
      .toReversed()

  const numeric = () => {
    const parsed = Number.parseFloat(amount())
    return Number.isFinite(parsed) ? parsed : 0
  }
  const breakdown = () => cashOutBreakdown(numeric())
  const overBalance = () => numeric() > balance() + 1e-9
  const canCashOut = () => linked() && numeric() >= MIN_CASH_OUT && !overBalance() && numeric() <= balance()

  const setPreset = (value: number) => {
    setAmount(Math.max(0, Math.min(balance(), value)).toFixed(2))
    setError(null)
  }

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (!canCashOut()) return
    const result = dispatch({ type: "cashOut", amount: numeric() })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setFlash(`${formatMoney(numeric())} is on its way to Neighborly Bank. Net ${formatMoney(breakdown().net)}.`)
    setAmount("")
  }

  const linkBank = () => {
    const result = dispatch({ type: "linkBank" })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setDialogOpen(false)
    setFlash("BankBridge connected Neighborly Bank. Cash-outs are unlocked.")
  }

  return (
    <Show
      when={props.joined}
      fallback={
        <MembersOnly
          navigate={props.navigate}
          eyebrow="MEMBERS ONLY"
          title="Cash out"
          copy="Join free, earn a balance, then come back and give us a 5% cut for the privilege."
        />
      }
    >
      <div class="pc-cashout">
        <PageHeading
          eyebrow="MONEY OUT · 5% PROCESSING FEE · MIN $2"
          title="Cash out"
          blurb="Your PlayCash balance is real to us. Turn it into bank money, which is real to everyone else."
          aside={
            <div class="pc-big-balance" data-testid="pc-cashout-balance">
              <span>Available to cash out</span>
              <strong>{formatMoney(balance())}</strong>
            </div>
          }
        />

        <Show when={flash()}>
          {(message) => (
            <output class="pc-flash" data-testid="pc-cashout-flash">
              {message()}
            </output>
          )}
        </Show>

        <div class="pc-cashout-grid">
          <section class="pc-panel pc-cashout-main">
            <div class="pc-panel-head">
              <span>{linked() ? "Transfer to your bank" : "Step 1 · Link your bank"}</span>
              <span class="pc-panel-note">{linked() ? "BankBridge® secure-ish" : "required"}</span>
            </div>

            <Show
              when={linked()}
              fallback={
                <div class="pc-linkbank">
                  <div class="pc-linkbank-art" aria-hidden="true">
                    <span class="pc-linkbank-node">PLAYCASH</span>
                    <span class="pc-linkbank-wire" />
                    <span class="pc-linkbank-node bank">BANK</span>
                  </div>
                  <h2>Your bank is not linked yet.</h2>
                  <p>
                    PlayCash uses <strong>BankBridge</strong> to connect to your bank. BankBridge is a third party. It
                    is definitely a third party. It knows a guy.
                  </p>
                  <Show when={bank()}>
                    <p class="pc-small">
                      We can see a Neighborly Bank account ending in {bank()!.accountNumber.slice(-4)}. Connect it to
                      unlock cash-outs.
                    </p>
                  </Show>
                  <button
                    class="pc-btn pc-btn-gold pc-btn-big"
                    onClick={() => setDialogOpen(true)}
                    data-testid="pc-link-bank"
                  >
                    {bank() ? "LINK YOUR BANK →" : "LINK A BANK →"}
                  </button>
                  <Show when={!bank()}>
                    <p class="pc-small">
                      No Neighborly Bank account yet?{" "}
                      <button class="pc-inline-link" onClick={() => props.openTab({ site: "bank", path: "" })}>
                        Open one at neighborly.bank
                      </button>{" "}
                      (it takes about nine seconds).
                    </p>
                  </Show>
                </div>
              }
            >
              <div class="pc-linked-chip" data-testid="pc-bank-linked">
                <span class="pc-linked-dot" aria-hidden="true" />
                <span>
                  Neighborly Bank ····{bank()?.accountNumber.slice(-4) ?? "0000"}
                  <em>linked via BankBridge</em>
                </span>
                <span class="pc-linked-ok">CONNECTED</span>
              </div>

              <form class="pc-cashout-form" onSubmit={submit}>
                <label class="pc-field">
                  <span>How much?</span>
                  <span class="pc-amount">
                    <span class="pc-amount-prefix">$</span>
                    <input
                      type="text"
                      inputmode="decimal"
                      placeholder="0.00"
                      value={amount()}
                      onInput={(event) => {
                        setAmount(event.currentTarget.value.replace(/[^0-9.]/g, ""))
                        setError(null)
                      }}
                      data-testid="pc-cashout-amount"
                      aria-describedby="pc-fee-note"
                    />
                  </span>
                </label>
                <div class="pc-amount-presets">
                  <button type="button" class="pc-btn pc-btn-blue pc-btn-sm" onClick={() => setPreset(MIN_CASH_OUT)}>
                    $2
                  </button>
                  <button
                    type="button"
                    class="pc-btn pc-btn-blue pc-btn-sm"
                    onClick={() => setPreset(balance() / 2)}
                    disabled={balance() < MIN_CASH_OUT}
                  >
                    Half
                  </button>
                  <button
                    type="button"
                    class="pc-btn pc-btn-blue pc-btn-sm"
                    onClick={() => setPreset(balance())}
                    disabled={balance() < MIN_CASH_OUT}
                  >
                    All {formatMoney(balance())}
                  </button>
                </div>

                <dl class="pc-breakdown" id="pc-fee-note">
                  <div>
                    <dt>Cash-out amount</dt>
                    <dd>{formatMoney(breakdown().amount)}</dd>
                  </div>
                  <div>
                    <dt>Processing fee (5%)</dt>
                    <dd class="pc-fee">−{formatMoney(breakdown().fee)}</dd>
                  </div>
                  <div class="pc-breakdown-total">
                    <dt>You receive</dt>
                    <dd>{formatMoney(breakdown().net)}</dd>
                  </div>
                </dl>

                <Show when={balance() < MIN_CASH_OUT}>
                  <p class="pc-small pc-warn">
                    The smallest cash out is {formatMoney(MIN_CASH_OUT)}. You need{" "}
                    {formatMoney(MIN_CASH_OUT - balance())} more — play a few ads.
                  </p>
                </Show>
                <Show when={overBalance() && !error()}>
                  <p class="pc-form-error">That is more than your balance. Ambition is free; the transfer is not.</p>
                </Show>
                <Show when={error()}>
                  {(message) => (
                    <p class="pc-form-error" role="alert">
                      {message()}
                    </p>
                  )}
                </Show>

                <button
                  type="submit"
                  class="pc-btn pc-btn-gold pc-btn-big"
                  disabled={!canCashOut()}
                  data-testid="pc-cashout-submit"
                >
                  CASH OUT {formatMoney(breakdown().amount)}
                </button>
                <p class="pc-small">
                  Lands in Neighborly Bank in about 3 seconds of game time. Pending transfers are shown below, ticking,
                  because transparency.
                </p>
              </form>
            </Show>
          </section>

          <aside class="pc-cashout-side">
            <section class="pc-panel">
              <div class="pc-panel-head">
                <span>Pending transfers</span>
                <span class="pc-panel-note">{pending().length} in flight</span>
              </div>
              <Show
                when={pending().length > 0}
                fallback={<p class="pc-empty-line">No transfers in flight. The bank is not expecting you.</p>}
              >
                <ul class="pc-transfer-list" data-testid="pc-pending-transfers">
                  <For each={pending()}>
                    {(transfer) => (
                      <li>
                        <span class="pc-transfer-amount">{formatMoney(transfer.amount)}</span>
                        <span class="pc-transfer-meta">
                          Fee {formatMoney(cashOutBreakdown(transfer.amount).fee)} ·{" "}
                          {Math.max(0, Math.ceil(transfer.ticksLeft / 60))}s
                        </span>
                        <span class="pc-transfer-ticks" aria-hidden="true">
                          <span style={{ width: `${Math.max(0, 100 - (transfer.ticksLeft / 180) * 100)}%` }} />
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </section>

            <section class="pc-panel">
              <div class="pc-panel-head">
                <span>Recent PlayCash activity</span>
              </div>
              <Show
                when={transactions().length > 0}
                fallback={<p class="pc-empty-line">Nothing yet. Ads pay here; games and VIP spend here.</p>}
              >
                <ul class="pc-tx-list" data-testid="pc-transactions">
                  <For each={transactions()}>
                    {(row) => (
                      <li>
                        <span class="pc-tx-label">{row.label}</span>
                        <span class={["pc-tx-amount", row.amount >= 0 ? "in" : "out"]}>
                          {row.amount >= 0 ? "+" : ""}
                          {formatMoney(row.amount)}
                        </span>
                        <span class="pc-tx-tick">t+{formatTime(row.tick / 60)}</span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </section>

            <section class="pc-panel pc-fineprint">
              <div class="pc-panel-head">
                <span>The 5% fee, explained</span>
              </div>
              <p>
                The fee covers processing, compliance, the server that runs this website, the bank that does not exist,
                and a small allowance for the founder's yacht. It is non-negotiable and also fictional.
              </p>
            </section>
          </aside>
        </div>

        <Dialog open={dialogOpen()} onOpenChange={(next) => setDialogOpen(next)}>
          <DialogBackdrop class="pc-dialog-backdrop" />
          <DialogContent class="pc-dialog">
            <div class="pc-dialog-head">
              <span class="pc-dialog-brand">
                BankBridge<span>®</span>
              </span>
              <p>Connecting your money to a website with a ™ in its name.</p>
            </div>
            <DialogTitle class="pc-dialog-title">Link a bank account</DialogTitle>
            <DialogDescription class="pc-dialog-desc">
              Choose the bank where your money currently lives. BankBridge will ask it very politely.
            </DialogDescription>

            <ul class="pc-bank-list">
              <For each={BANKS}>
                {(entry) => (
                  <li>
                    <button
                      type="button"
                      class={["pc-bank", choice() === entry.id ? "active" : "", entry.supported ? "" : "muted"]}
                      aria-pressed={choice() === entry.id ? "true" : "false"}
                      onClick={() => setChoice(entry.id)}
                      data-testid={`pc-bank-${entry.id}`}
                    >
                      <span class="pc-bank-name">{entry.name}</span>
                      <span class="pc-bank-tagline">{entry.tagline}</span>
                      <span class={["pc-bank-badge", entry.supported ? "ok" : ""]}>
                        {entry.supported ? "SUPPORTED" : "UNSUPPORTED"}
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>

            <Show when={choice() !== "neighborly"}>
              <output class="pc-dialog-warn">
                That bank is not supported in your region, or in any region. Try Neighborly Bank.
              </output>
            </Show>

            <Show when={choice() === "neighborly" && bank() === null}>
              <div class="pc-dialog-warn" data-testid="pc-no-bank">
                <strong>No account found.</strong>
                <p>BankBridge cannot see a Neighborly Bank account on this browser. Open one first.</p>
                <button
                  class="pc-btn pc-btn-gold"
                  onClick={() => {
                    setDialogOpen(false)
                    props.openTab({ site: "bank", path: "" })
                  }}
                >
                  OPEN NEIGHBORLY.BANK
                </button>
              </div>
            </Show>

            <Show when={choice() === "neighborly" && bank() !== null && !linked()}>
              <div class="pc-dialog-found" data-testid="pc-bank-found">
                <span class="pc-linked-dot" aria-hidden="true" />
                <span>
                  Found Neighborly Bank account ending in <strong>{bank()!.accountNumber.slice(-4)}</strong>
                </span>
              </div>
            </Show>

            <Show when={error()}>
              {(message) => (
                <p class="pc-form-error" role="alert">
                  {message()}
                </p>
              )}
            </Show>

            <div class="pc-dialog-actions">
              <Show when={choice() === "neighborly" && bank() !== null && !linked()}>
                <button class="pc-btn pc-btn-gold" onClick={linkBank} data-testid="pc-bank-connect">
                  CONNECT ACCOUNT
                </button>
              </Show>
              <DialogClose class="pc-btn pc-btn-ghost">Cancel</DialogClose>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </Show>
  )
}
