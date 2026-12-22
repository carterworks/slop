import { createSignal, Show } from "solid-js"
import type { SiteTarget } from "../../shell/types.ts"
import { dispatch, view } from "../../state/game.ts"
import { formatMoney } from "../../format.ts"
import { playerHandle } from "./data.ts"

const USERNAME = /^[a-z0-9._]{3,20}$/

export function JoinPage(props: {
  navigate: (target: SiteTarget) => void
  openTab: (target: SiteTarget) => void
  joined: boolean
  email: string | null
}) {
  const [handle, setHandle] = createSignal<string | null>(null)
  const username = () =>
    handle() ??
    playerHandle(props.email)
      .replace(/[^a-z0-9._]/g, "")
      .slice(0, 20)
  const [age, setAge] = createSignal(false)
  const [offers, setOffers] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)

  const usernameOk = () => USERNAME.test(username())
  const canSubmit = () => props.email !== null && age() && usernameOk()

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (!canSubmit()) return
    const result = dispatch({ type: "joinSite" })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    props.navigate({ site: "playcash", path: "" })
  }

  if (props.joined) {
    return (
      <div class="pc-narrow">
        <section class="pc-panel pc-join-welcome" data-testid="pc-join-already">
          <p class="pc-eyebrow">MEMBERS ONLY</p>
          <h1>You're already in, {playerHandle(props.email)}.</h1>
          <p>
            Your PlayCash account is open and your balance is {formatMoney(view()?.siteBalance ?? 0)}. There is nothing
            left to sign. Go play something.
          </p>
          <div class="pc-join-actions">
            <button
              class="pc-btn pc-btn-gold pc-btn-big"
              onClick={() => props.navigate({ site: "playcash", path: "" })}
            >
              ENTER THE ARCADE ▶
            </button>
            <button
              class="pc-btn pc-btn-blue pc-btn-big"
              onClick={() => props.navigate({ site: "playcash", path: "cashout" })}
            >
              CASH OUT
            </button>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div class="pc-join-page">
      <section class="pc-panel pc-join-card">
        <div class="pc-join-head">
          <p class="pc-eyebrow">STEP 1 OF 1 · FREE FOREVER*</p>
          <h1>Create your free PlayCash account</h1>
          <p class="pc-join-sub">
            One account. Four games. Unlimited ads. The arcade pays you every time a sponsor says hello.
          </p>
        </div>

        <Show
          when={props.email !== null}
          fallback={
            <div class="pc-notice" data-testid="pc-join-needs-email">
              <strong>You need an email address first.</strong>
              <p>
                PlayCash sends your payouts, receipts and a deeply unnecessary number of newsletters to your inbox.
                Create a free ZooMail address and come back.
              </p>
              <button
                class="pc-btn pc-btn-gold"
                onClick={() => props.openTab({ site: "zoomail", path: "" })}
                data-testid="pc-join-get-email"
              >
                GET A FREE ZOOMAIL ADDRESS
              </button>
            </div>
          }
        >
          <form class="pc-form" onSubmit={submit}>
            <label class="pc-field">
              <span>Email address</span>
              <input type="email" value={props.email ?? ""} readonly data-testid="pc-join-email" />
              <small>From your ZooMail account. We will never sell it. We will rent it.</small>
            </label>

            <label class="pc-field">
              <span>Display name</span>
              <input
                type="text"
                value={username()}
                maxlength={20}
                onInput={(event) => setHandle(event.currentTarget.value.toLowerCase())}
                data-testid="pc-join-username"
                aria-invalid={usernameOk() ? undefined : "true"}
              />
              <small>3–20 characters: lowercase letters, numbers, dots, underscores.</small>
              <Show when={!usernameOk()}>
                <span class="pc-field-error">That name is not allowed. Try fewer symbols.</span>
              </Show>
            </label>

            <fieldset class="pc-check-group">
              <legend>Before we begin</legend>
              <label class="pc-check">
                <input
                  type="checkbox"
                  checked={age()}
                  onChange={(event) => setAge(event.currentTarget.checked)}
                  data-testid="pc-join-age"
                />
                <span>I am 13 or older, and I have read the terms that I will not read.</span>
              </label>
              <label class="pc-check">
                <input
                  type="checkbox"
                  checked={offers()}
                  onChange={(event) => setOffers(event.currentTarget.checked)}
                />
                <span>Send me offers from PlayCash partners. All of them. At once. (Optional, allegedly.)</span>
              </label>
            </fieldset>

            <Show when={error()}>
              {(message) => (
                <p class="pc-form-error" role="alert">
                  {message()}
                </p>
              )}
            </Show>

            <button
              class="pc-btn pc-btn-gold pc-btn-big pc-join-submit"
              type="submit"
              disabled={!canSubmit()}
              data-testid="pc-join-submit"
            >
              {age() ? "CREATE MY FREE ACCOUNT" : "TICK THE AGE BOX TO CONTINUE"}
            </button>
            <p class="pc-join-fine">
              By joining you agree to receive ads, watch ads, close ads and think about ads. This is the entire product.
            </p>
          </form>
        </Show>
      </section>

      <aside class="pc-panel pc-join-side">
        <div class="pc-panel-head">
          <span>What you get</span>
        </div>
        <ul class="pc-perk-list">
          <li>
            <strong>Real* money</strong>
            <span>Every completed ad pays into your PlayCash balance.</span>
          </li>
          <li>
            <strong>Cash out at $2</strong>
            <span>5% processing fee. The bank is fake. The fee is also fake. It's fine.</span>
          </li>
          <li>
            <strong>Badges</strong>
            <span>First Blood, Payday, Collector. Nobody asked for these.</span>
          </li>
          <li>
            <strong>VIP after $250</strong>
            <span>Earn 1.6× per ad and get a shinier badge.</span>
          </li>
        </ul>
        <p class="pc-join-quote">
          “I played for six minutes and I already have a balance. My boss is going to be so mad.”
          <span>— lil_money_07, Top Player</span>
        </p>
        <p class="pc-join-tiny">
          *Money is simulated. Payouts are simulated. Your time, however, is real. PlayCash is a parody of the
          get-paid-to-play internet, not an offer of employment.
        </p>
      </aside>

      <section class="pc-how pc-join-next" aria-label="What happens after you join">
        <div class="pc-how-step">
          <span class="pc-how-num">1</span>
          <strong>CONFIRM YOUR ACCOUNT</strong>
          <p>We send a welcome email to your ZooMail inbox. It is the first of many. Sorry.</p>
        </div>
        <div class="pc-how-step">
          <span class="pc-how-num">2</span>
          <strong>PLAY HOPPY GAP</strong>
          <p>Lose a round on purpose. The ad pays either way, as long as you close it.</p>
        </div>
        <div class="pc-how-step">
          <span class="pc-how-num">3</span>
          <strong>CASH OUT AT $2</strong>
          <p>Link Neighborly Bank and turn credits into bank money, minus our 5% cut.</p>
        </div>
      </section>
      <p class="pc-join-after">
        No credit card. No interviews. No experience necessary, though the experience of having played a browser game
        before is helpful. PlayCash is a parody; the ads are fake, the money is fake, and the 5% fee is unfortunately
        also fake.
      </p>
    </div>
  )
}
