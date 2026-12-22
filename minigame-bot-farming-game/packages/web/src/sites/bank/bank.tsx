import { createMemo, createSignal, For, onSettled, Show } from "solid-js"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/solid/dialog"
import type { GameView } from "@farm/sim"
import type { SiteProps } from "../../shell/types.ts"
import { formatMoney, formatTime } from "../../format.ts"
import { dispatch, view } from "../../state/game.ts"
import { formatBankDate, maskAccount, statementText } from "./statement.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./bank.css"

type BankPage = "home" | "statements" | "security" | "contact"

const PAGES: readonly { readonly id: BankPage; readonly label: string }[] = [
  { id: "home", label: "Accounts" },
  { id: "statements", label: "Statements" },
  { id: "security", label: "Security" },
  { id: "contact", label: "Contact" },
]

function pageOf(path: string): BankPage {
  const clean = path
    .split("?")[0]!
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase()
  return PAGES.find((page) => page.id === clean)?.id ?? "home"
}

const SEALS = ["anchor", "lighthouse", "quill", "kettle", "oak", "gate"] as const
type Seal = (typeof SEALS)[number]

const SEAL_PATHS: Record<Seal, readonly string[]> = {
  anchor: ["M16 5v22", "M10 9h12", "M6 18c0 6 4 9 10 9s10-3 10-9", "M4 18l2-2 2 2", "M24 18l2-2 2 2"],
  lighthouse: ["M11 27h10", "M13 27l1-16h4l1 16", "M11 11h10", "M14 7h4", "M12 15h8", "M12 21h8"],
  quill: ["M26 5C16 8 10 14 7 25l4-1C14 17 19 12 26 5Z", "M9 23c3-1 6-2 9-5", "M6 28h9"],
  kettle: ["M8 14h16v8a4 4 0 0 1-4 4h-8a4 4 0 0 1-4-4z", "M24 17h3a2 2 0 0 1 0 4h-3", "M11 14c0-4 2-6 5-6s5 2 5 6"],
  oak: ["M16 28v-9", "M16 19c-6 0-8-5-6-8s5-4 6-2c1-2 4-1 6 2s0 8-6 8z", "M11 23h10"],
  gate: ["M8 28V9h16v19", "M8 13h16", "M8 17h16", "M8 21h16", "M16 28v-6"],
}

function SealIcon(props: { seal: Seal; size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={props.size ?? 32} height={props.size ?? 32} fill="none" aria-hidden="true">
      <For each={SEAL_PATHS[props.seal]}>
        {(d) => <path d={d} stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" />}
      </For>
    </svg>
  )
}

function LockSeal() {
  return (
    <span class="bank-seal" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
        <rect x="5" y="10" width="14" height="10" rx="1.5" stroke="currentColor" stroke-width="1.4" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.4" />
        <circle cx="12" cy="15" r="1.4" fill="currentColor" />
      </svg>
    </span>
  )
}

function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function BankHeader(props: { page: BankPage; go: (page: BankPage) => void }) {
  return (
    <header class="bank-head">
      <div class="bank-head-inner">
        <div class="bank-wordmark">
          <span class="bank-wordmark-name">Neighborly Bank &amp; Trust</span>
          <span class="bank-wordmark-est">Est. 1887 · Member N.B.G.</span>
        </div>
        <LockSeal />
      </div>
      <nav class="bank-nav" aria-label="Bank sections">
        <For each={PAGES}>
          {(entry) => (
            <button
              class={["bank-nav-item", { active: props.page === entry.id }]}
              onClick={() => props.go(entry.id)}
              data-testid={`bank-nav-${entry.id}`}
              aria-current={props.page === entry.id ? "page" : undefined}
            >
              {entry.label}
            </button>
          )}
        </For>
        <span class="bank-nav-fineprint">Online banking hours: always, unfortunately.</span>
      </nav>
    </header>
  )
}

function OpenAccount() {
  const [name, setName] = createSignal("")
  const [maiden, setMaiden] = createSignal("")
  const [seal, setSeal] = createSignal<Seal | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const ready = () => name().trim().length > 0 && maiden().trim().length > 0 && seal() !== null

  const submit = (event: Event) => {
    event.preventDefault()
    const result = dispatch({ type: "openBank" })
    if (!result.ok) setError(result.error)
  }

  return (
    <section class="bank-panel bank-open" data-testid="bank-open-form">
      <p class="bank-kicker">New accounts</p>
      <h1 class="bank-h1">Open a checking account</h1>
      <p class="bank-lede">It takes a moment to open and considerably longer to close. Both are normal.</p>
      <div class="bank-interstitial">
        <LockSeal />
        <p>
          <strong>For your security,</strong> we will ask you to confirm a few details we have no way of verifying. This
          protects you from people who also cannot verify them.
        </p>
      </div>
      <form onSubmit={submit} class="bank-form">
        <label class="bank-field">
          <span>Full legal name</span>
          <input
            value={name()}
            onInput={(event) => setName(event.currentTarget.value)}
            autocomplete="name"
            data-testid="bank-name"
          />
        </label>
        <label class="bank-field">
          <span>Mother&rsquo;s maiden name</span>
          <input
            value={maiden()}
            onInput={(event) => setMaiden(event.currentTarget.value)}
            autocomplete="off"
            data-testid="bank-maiden-name"
          />
          <small>Used to identify you, and to identify your mother, who we will not contact.</small>
        </label>
        <fieldset class="bank-field bank-seal-field">
          <legend>Security image</legend>
          <p class="bank-hint">Choose the image you will be shown each time you forget it.</p>
          <div class="bank-seal-grid" role="radiogroup" aria-label="Security image">
            <For each={SEALS}>
              {(option) => (
                <label class={["bank-seal-option", { selected: seal() === option }]}>
                  <input
                    type="radio"
                    name="bank-security-image"
                    value={option}
                    checked={seal() === option}
                    onChange={() => setSeal(option)}
                    aria-label={`Security image: ${option}`}
                    data-testid={`bank-seal-${option}`}
                  />
                  <SealIcon seal={option} />
                </label>
              )}
            </For>
          </div>
        </fieldset>
        <Show when={error()}>{(message) => <p class="bank-error">{message()}</p>}</Show>
        <div class="bank-form-actions">
          <button class="bank-btn bank-btn-primary" type="submit" disabled={!ready()} data-testid="bank-open-submit">
            Open my account
          </button>
          <span class="bank-fineprint">
            By continuing you agree to the Deposit Account Agreement, which you have not read.
          </span>
        </div>
      </form>
    </section>
  )
}

interface BankRow {
  readonly tick: number
  readonly label: string
  readonly amount: number
  readonly balance: number
}

function bankRows(data: GameView): BankRow[] {
  const entries = data.transactions.filter((entry) => entry.account === "bank")
  const total = entries.reduce((sum, entry) => sum + entry.amount, 0)
  let balance = data.cash - total
  const rows: BankRow[] = []
  for (const entry of entries) {
    balance += entry.amount
    rows.push({ tick: entry.tick, label: entry.label, amount: entry.amount, balance })
  }
  return rows.toReversed()
}

function Summary(props: { go: (page: BankPage) => void }) {
  const data = () => view()
  const rows = createMemo(() => {
    const current = data()
    return current ? bankRows(current) : []
  })
  const pending = createMemo(() => {
    const current = data()
    if (!current) return []
    return current.pendingCashOuts.map((transfer) => ({
      amount: Math.round(transfer.amount * 0.95 * 100) / 100,
      landsAt: current.tick + transfer.ticksLeft,
      ticksLeft: transfer.ticksLeft,
    }))
  })

  const download = () => {
    const current = data()
    if (!current) return
    const entries = current.transactions.filter((entry) => entry.account === "bank")
    const opening = entries.reduce((sum, entry) => sum + entry.amount, 0)
    downloadText(
      "neighborly-statement.txt",
      statementText({
        accountNumber: current.account.bank?.accountNumber ?? "",
        entries: entries.map((entry) => ({ tick: entry.tick, label: entry.label, amount: entry.amount })),
        openingBalance: current.cash - opening,
        closingBalance: current.cash,
        fromTick: 0,
        toTick: current.tick,
      }),
    )
  }

  return (
    <div class="bank-summary" data-testid="bank-home">
      <div class="bank-summary-head">
        <div>
          <p class="bank-kicker">Accounts summary</p>
          <h1 class="bank-h1">Checking</h1>
        </div>
        <p class="bank-asof">As of {formatBankDate(data()?.tick ?? 0)}</p>
      </div>

      <section class="bank-panel bank-balance-panel">
        <div class="bank-balance-main">
          <p class="bank-label">Available balance</p>
          <p class="bank-balance" data-testid="bank-balance">
            {formatMoney(data()?.cash ?? 0)}
          </p>
          <p class="bank-account-line">
            Checking · Primary · Account{" "}
            <span data-testid="bank-account-number">{maskAccount(data()?.account.bank?.accountNumber ?? "")}</span>
          </p>
          <p class="bank-fineprint">Routing 011-1887 · Opened in branch, eventually.</p>
        </div>
        <div class="bank-balance-actions">
          <button class="bank-btn" disabled title="Contact your branch" data-testid="bank-transfer">
            Transfer
          </button>
          <span class="bank-note">Transfers are by appointment with your branch manager.</span>
          <button class="bank-btn" onClick={() => props.go("statements")} data-testid="bank-statements-link">
            Statements
          </button>
        </div>
      </section>

      <section class="bank-panel">
        <div class="bank-panel-head">
          <h2 class="bank-h2">Pending deposits</h2>
          <span class="bank-tag">In transit</span>
        </div>
        <Show
          when={pending().length > 0}
          fallback={
            <p class="bank-empty">No deposits in transit. Deposits that arrive are listed below, permanently.</p>
          }
        >
          <table class="bank-table" data-testid="bank-pending">
            <thead>
              <tr>
                <th scope="col">Expected</th>
                <th scope="col">Description</th>
                <th scope="col" class="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={pending()}>
                {(transfer) => (
                  <tr>
                    <td>{formatBankDate(transfer.landsAt)}</td>
                    <td>
                      Deposit from PlayCash{" "}
                      <span class="bank-dim">· fee deducted · {formatTime(transfer.ticksLeft / 60)}</span>
                    </td>
                    <td class="num">{formatMoney(transfer.amount)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
      </section>

      <section class="bank-panel">
        <div class="bank-panel-head">
          <h2 class="bank-h2">Transaction history</h2>
          <button class="bank-link" onClick={download} data-testid="bank-statement-download">
            Download statement (.txt)
          </button>
        </div>
        <Show
          when={rows().length > 0}
          fallback={<p class="bank-empty">No transactions yet. Your account is new, and so is your money.</p>}
        >
          <div class="bank-table-wrap">
            <table class="bank-table" data-testid="bank-transactions">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Description</th>
                  <th scope="col" class="num">
                    Amount
                  </th>
                  <th scope="col" class="num">
                    Balance
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {(row) => (
                    <tr>
                      <td class="bank-date">{formatBankDate(row.tick)}</td>
                      <td>{row.label}</td>
                      <td class="num">
                        {row.amount < 0 ? `-${formatMoney(-row.amount)}` : `+${formatMoney(row.amount)}`}
                      </td>
                      <td class="num">{formatMoney(row.balance)}</td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <p class="bank-fineprint">
          Entries appear in the order they occurred. Entries that did not occur are not shown.
        </p>
      </section>

      <div class="bank-interstitial">
        <LockSeal />
        <p>
          <strong>For your security,</strong> we have logged you out of nothing, changed nothing, and notified no one.
          Please continue to bank as if this were a normal bank.
        </p>
      </div>
    </div>
  )
}

function Statements() {
  const days = createMemo(() => {
    const current = view()
    if (!current) return []
    const seen = new Set<number>()
    for (const entry of current.transactions) {
      if (entry.account !== "bank") continue
      seen.add(1 + Math.floor((9 * 60 + Math.floor(entry.tick / 60)) / (24 * 60)))
    }
    if (seen.size === 0) seen.add(1)
    return [...seen].toSorted((a, b) => b - a)
  })

  const download = (day: number) => {
    const current = view()
    if (!current) return
    const fromTick = Math.max(0, ((day - 1) * 24 * 60 - 9 * 60) * 60)
    const toTick = Math.max(fromTick, (day * 24 * 60 - 9 * 60) * 60)
    const entries = current.transactions
      .filter((entry) => entry.account === "bank" && entry.tick >= fromTick && entry.tick < toTick)
      .map((entry) => ({ tick: entry.tick, label: entry.label, amount: entry.amount }))
    const total = current.transactions
      .filter((entry) => entry.account === "bank" && entry.tick < fromTick)
      .reduce((sum, entry) => sum + entry.amount, 0)
    const opening = current.cash - total - entries.reduce((sum, entry) => sum + entry.amount, 0)
    downloadText(
      `neighborly-statement-day-${day}.txt`,
      statementText({
        accountNumber: current.account.bank?.accountNumber ?? "",
        entries,
        openingBalance: opening,
        closingBalance: opening + entries.reduce((sum, entry) => sum + entry.amount, 0),
        fromTick,
        toTick: Math.min(toTick, Math.max(fromTick, current.tick)),
      }),
    )
  }

  return (
    <section class="bank-panel" data-testid="bank-statements">
      <p class="bank-kicker">Records</p>
      <h1 class="bank-h1">Statements</h1>
      <p class="bank-lede">
        Statements are generated daily, whether or not anything happened. Nothing usually happens.
      </p>
      <table class="bank-table">
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Account</th>
            <th scope="col" class="num">
              Document
            </th>
          </tr>
        </thead>
        <tbody>
          <For each={days()}>
            {(day) => (
              <tr>
                <td>Day {day}</td>
                <td>Checking · {maskAccount(view()?.account.bank?.accountNumber ?? "")}</td>
                <td class="num">
                  <button class="bank-link" onClick={() => download(day)} data-testid={`bank-statement-day-${day}`}>
                    Download (.txt)
                  </button>
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
      <p class="bank-fineprint">
        Paper statements are available by post, in an envelope, to a physical address, which we will ask for in a form
        that does not exist yet.
      </p>
    </section>
  )
}

function Security() {
  return (
    <section class="bank-panel" data-testid="bank-security">
      <p class="bank-kicker">Security center</p>
      <h1 class="bank-h1">Your security is our second priority</h1>
      <div class="bank-interstitial">
        <LockSeal />
        <p>
          <strong>For your security,</strong> we recommend you never share your account number, your security image, or
          this page with anyone, except us, in an email, which is secure.
        </p>
      </div>
      <h2 class="bank-h2">Security image</h2>
      <p class="bank-lede">
        Your security image is displayed whenever you log in, so that you may confirm it is you, or that it is not.
      </p>
      <div class="bank-seal-grid bank-seal-grid-static">
        <For each={SEALS.slice(0, 3)}>
          {(option) => (
            <span class="bank-seal-option selected">
              <SealIcon seal={option} />
            </span>
          )}
        </For>
      </div>
      <h2 class="bank-h2">Known issues</h2>
      <ul class="bank-list">
        <li>Someone may ask for your password. Do not give it to them. Give it to us.</li>
        <li>
          Emails from Neighborly Bank are always genuine. Emails claiming to be from Neighborly Bank are also genuine.
        </li>
        <li>The padlock in your browser means the connection is secure. It does not mean anything else is.</li>
      </ul>
    </section>
  )
}

function Contact() {
  return (
    <section class="bank-panel" data-testid="bank-contact">
      <p class="bank-kicker">Contact</p>
      <h1 class="bank-h1">Visit a branch</h1>
      <p class="bank-lede">
        Our branches are open Monday through Friday, 9:00 to 15:00, except on days that end in a y.
      </p>
      <table class="bank-table">
        <tbody>
          <tr>
            <th scope="row">Telephone</th>
            <td>1-800-NEIGHBOR (hold time: a while)</td>
          </tr>
          <tr>
            <th scope="row">Email</th>
            <td>no-reply@neighborly.bank — replies are not read, by design</td>
          </tr>
          <tr>
            <th scope="row">Branch</th>
            <td>1887 Trust Avenue, Suite 2, next to the stationery shop</td>
          </tr>
          <tr>
            <th scope="row">Manager</th>
            <td>Doug. He is aware.</td>
          </tr>
        </tbody>
      </table>
    </section>
  )
}

function BankFooter() {
  return (
    <footer class="bank-foot">
      <div class="bank-foot-cols">
        <div>
          <strong>Neighborly Bank &amp; Trust</strong>
          <p>Est. 1887. Still here. Still stuffy.</p>
        </div>
        <div>
          <strong>Deposits</strong>
          <p>Deposits insured by the Neighborly Pinky Promise, up to an amount we would rather not specify.</p>
        </div>
        <div>
          <strong>Legal</strong>
          <p>
            Equal Housing Lender. Not a lender. Not a housing. Member N.B.G. All rights reserved, most of them
            retroactively.
          </p>
        </div>
      </div>
      <p class="bank-foot-line">
        Neighborly Bank &amp; Trust is a fictional institution. Any resemblance to a bank you have used is a coincidence
        you should discuss with your branch manager.
      </p>
    </footer>
  )
}

function SessionModal() {
  const [open, setOpen] = createSignal(false)
  const [secondsLeft, setSecondsLeft] = createSignal(120)
  const [nextExpiry, setNextExpiry] = createSignal(25)

  onSettled(() => {
    const timer = setInterval(() => {
      if (open()) {
        const left = secondsLeft() - 1
        if (left <= 0) {
          setOpen(false)
          setSecondsLeft(120)
          setNextExpiry(90)
          return
        }
        setSecondsLeft(left)
        return
      }
      const next = nextExpiry() - 1
      if (next <= 0) {
        setOpen(true)
        setSecondsLeft(120)
        setNextExpiry(90)
        return
      }
      setNextExpiry(next)
    }, 1000)
    // onSettled has no owner scope in Solid 2: registering onCleanup here throws and halts
    // reactivity. Returning the cleanup is the supported form.
    return () => clearInterval(timer)
  })

  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogBackdrop class="bank-modal-backdrop" />
      <DialogContent class="bank-modal" data-testid="bank-session-modal">
        <DialogTitle class="bank-modal-title">Your session will expire in {formatTime(secondsLeft())}</DialogTitle>
        <DialogDescription class="bank-modal-copy">
          For your security, we interrupt you periodically to confirm that you are still you. This confirmation does not
          expire anything.
        </DialogDescription>
        <div class="bank-modal-actions">
          <DialogClose
            class="bank-btn bank-btn-primary"
            action={() => {
              setSecondsLeft(120)
              setNextExpiry(90)
            }}
            data-testid="bank-continue"
          >
            Continue
          </DialogClose>
          <DialogClose class="bank-btn">Sign out</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function BankSite(props: SiteProps) {
  const page = createMemo(() => pageOf(props.path))
  const go = (next: BankPage) => props.navigate({ site: "bank", path: next === "home" ? "" : next })

  return (
    <div class="site-bank" data-testid="site-bank">
      <BankHeader page={page()} go={go} />
      <main class="bank-body">
        <Show when={view()} fallback={<p class="bank-empty">Please wait while we fetch your details, slowly.</p>}>
          {(_data) => (
            <>
              <Show when={page() === "home"}>
                <Show when={view()?.account.bank} fallback={<OpenAccount />}>
                  <Summary go={go} />
                </Show>
              </Show>
              <Show when={page() === "statements"}>
                <Statements />
              </Show>
              <Show when={page() === "security"}>
                <Security />
              </Show>
              <Show when={page() === "contact"}>
                <Contact />
              </Show>
            </>
          )}
        </Show>
      </main>
      <BankFooter />
      <SessionModal />
    </div>
  )
}
