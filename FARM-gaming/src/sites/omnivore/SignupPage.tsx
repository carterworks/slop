import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { useMachine } from "@xstate/react"
import { useEffect, useState, type FormEvent } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"
import { SimLink } from "../../browser/nav.tsx"
import { errorText, useHasAccount, useSession, useSiteMutation } from "../kit.ts"
import { useAccounts } from "./accounts.ts"
import { HOST, hostOf } from "./shared.ts"
import { addressFor, signupMachine, type SignupDetails, type SignupField } from "./signupMachine.ts"
import styles from "./OmnivoreSite.module.css"
import { fromPromise } from "xstate"

const STEPS = [
  { id: "name", label: "Choose your ID" },
  { id: "password", label: "Pick a password" },
  { id: "captcha", label: "Prove you're human" },
] as const

export function SignupPage() {
  const hasAccount = useHasAccount()
  const { startNew } = useAccounts()
  // Signing up creates the account mid-wizard; only the state on arrival decides this page.
  const [arrivedWithAccount, setArrivedWithAccount] = useState(hasAccount)
  if (arrivedWithAccount)
    return (
      <AlreadyRegisteredNotice
        onNew={() => {
          startNew()
          setArrivedWithAccount(false)
        }}
      />
    )
  return <SignupWizard />
}

function AlreadyRegisteredNotice(props: { onNew: () => void }) {
  const session = useSession()
  return (
    <section className={styles.box}>
      <h1 className={styles.boxTitle}>You already have an Omnivore Account</h1>
      <p>This computer already has an Omnivore Account. We recognized you right away.</p>
      <div className={styles.actions}>
        {session ? (
          <Link to="/account" className={styles.pill}>
            Go to My Account
          </Link>
        ) : (
          <Link to="/login" className={styles.pill}>
            Sign in instead
          </Link>
        )}
        <button type="button" className={styles.pillAlt} onClick={props.onNew}>
          Create another account
        </button>
      </div>
    </section>
  )
}

function SignupWizard() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const continueUrl = params.get("continue")
  const signUp = useSiteMutation(HOST, "signUp", (d: SignupDetails) => ({
    type: "signUp",
    ...d,
  }))
  // TanStack keeps mutateAsync stable for the observer lifetime, so the machine can capture it once.
  const submit = signUp.mutateAsync
  const [machine] = useState(() =>
    signupMachine.provide({
      actors: {
        submit: fromPromise<unknown, SignupDetails>(({ input }) => submit(input)),
      },
    }),
  )
  const [seed] = useState(() => Date.now() % 100_000)
  const [state, send] = useMachine(machine, { input: { seed } })
  const c = state.context

  const done = state.matches("done")
  useEffect(() => {
    if (done) {
      navigate(continueUrl ? `/welcome?continue=${encodeURIComponent(continueUrl)}` : "/welcome")
    }
  }, [done, navigate, continueUrl])

  const set = (field: SignupField) => (value: string) => send({ type: "UPDATE", field, value })
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    send({ type: "NEXT" })
  }

  const current = state.matches("submitting") || done ? "captcha" : (state.value as string)
  const index = STEPS.findIndex((s) => s.id === current)
  const busy = state.matches("submitting")

  return (
    <div className={styles.signup}>
      <h1 className={styles.pageTitle}>Create your Omnivore Account</h1>
      <p className={styles.muted}>
        It takes about a minute, and you'll never have to sign up for anything again.
        {continueUrl ? ` Afterwards we'll send you back to ${hostOf(continueUrl)}.` : ""}
      </p>
      <ol className={styles.steps} aria-label="Sign-up progress">
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            className={styles.step}
            data-state={i < index ? "done" : i === index ? "current" : "todo"}
            aria-current={i === index ? "step" : undefined}
          >
            <span className={styles.stepNumber}>{i + 1}</span> {s.label}
          </li>
        ))}
      </ol>
      <form className={styles.wizard} onSubmit={onSubmit} noValidate>
        {current === "name" ? (
          <>
            <h2 className={styles.panelTitle}>Step 1 of 3: Choose your Omnivore ID</h2>
            <Field invalid={Boolean(c.errors.displayName)}>
              <FieldLabel className={styles.label}>Your name</FieldLabel>
              <Input
                className={styles.input}
                name="name"
                autoComplete="name"
                enterKeyHint="next"
                value={c.displayName}
                onValueChange={set("displayName")}
              />
              <FieldDescription className={styles.hint}>
                Shown to your friends, your contacts and our advertising partners.
              </FieldDescription>
              {c.errors.displayName ? (
                <FieldError match className={styles.error}>
                  {c.errors.displayName}
                </FieldError>
              ) : null}
            </Field>
            <Field invalid={Boolean(c.errors.username)}>
              <FieldLabel className={styles.label}>Username</FieldLabel>
              <Input
                className={styles.input}
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                value={c.username}
                onValueChange={set("username")}
              />
              <FieldDescription className={styles.hint}>
                Your email address will be{" "}
                <b className={styles.address}>{addressFor(c.username)}</b>
              </FieldDescription>
              {c.errors.username ? (
                <FieldError match className={styles.error}>
                  {c.errors.username}
                </FieldError>
              ) : null}
            </Field>
          </>
        ) : null}

        {current === "password" ? (
          <>
            <h2 className={styles.panelTitle}>Step 2 of 3: Pick a password</h2>
            {/* Lets password managers file the new password under the right account. */}
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={c.username.trim().toLowerCase()}
              readOnly
              hidden
            />
            <Field invalid={Boolean(c.errors.password)}>
              <FieldLabel className={styles.label}>Password</FieldLabel>
              <Input
                className={styles.input}
                name="new-password"
                type="password"
                autoComplete="new-password"
                enterKeyHint="next"
                value={c.password}
                onValueChange={set("password")}
              />
              <FieldDescription className={styles.hint}>
                At least 6 characters. Please don't use "password". 41% of our members already do.
              </FieldDescription>
              {c.errors.password ? (
                <FieldError match className={styles.error}>
                  {c.errors.password}
                </FieldError>
              ) : null}
            </Field>
            <Field invalid={Boolean(c.errors.confirm)}>
              <FieldLabel className={styles.label}>Type it again</FieldLabel>
              <Input
                className={styles.input}
                name="confirm-password"
                type="password"
                autoComplete="new-password"
                enterKeyHint="next"
                value={c.confirm}
                onValueChange={set("confirm")}
              />
              {c.errors.confirm ? (
                <FieldError match className={styles.error}>
                  {c.errors.confirm}
                </FieldError>
              ) : null}
            </Field>
            <PasswordMeter password={c.password} />
          </>
        ) : null}

        {current === "captcha" ? (
          <>
            <h2 className={styles.panelTitle}>Step 3 of 3: Prove you're a human</h2>
            <p>Robots can't read squiggly letters. That's how we keep OmniMail free of spam.</p>
            <div className={styles.captchaRow}>
              <Captcha word={c.captchaWord} seed={c.seed} />
              <button
                type="button"
                className={styles.linkButton}
                disabled={busy}
                onClick={() => send({ type: "NEW_CAPTCHA" })}
              >
                Try different letters
              </button>
            </div>
            <Field invalid={Boolean(c.errors.captcha)}>
              <FieldLabel className={styles.label}>Type the letters you see</FieldLabel>
              <Input
                className={styles.input}
                name="captcha"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                value={c.captcha}
                onValueChange={set("captcha")}
                disabled={busy}
              />
              <FieldDescription className={styles.hint}>
                Letters are not case-sensitive.
              </FieldDescription>
              {c.errors.captcha ? (
                <FieldError match className={styles.error}>
                  {c.errors.captcha}
                </FieldError>
              ) : null}
            </Field>
            {c.failure ? (
              <p className={styles.error} role="alert">
                {errorText(c.failure)}
              </p>
            ) : null}
            <p className={styles.small}>
              By creating an account you agree to the <Link to="/privacy">Terms of Service</Link>{" "}
              and to receive helpful offers from Omnivore and our partners.
            </p>
          </>
        ) : null}

        <div className={styles.wizardActions}>
          {current !== "name" ? (
            <button
              type="button"
              className={styles.pillAlt}
              disabled={busy}
              onClick={() => send({ type: "BACK" })}
            >
              Back
            </button>
          ) : null}
          <button type="submit" className={styles.pill} disabled={busy}>
            {current === "captcha"
              ? busy
                ? "Creating your account..."
                : "Create my account"
              : "Next step"}
          </button>
        </div>
      </form>
    </div>
  )
}

function PasswordMeter({ password }: { password: string }) {
  const score =
    (password.length >= 6 ? 1 : 0) +
    (password.length >= 10 ? 1 : 0) +
    (/[0-9]/.test(password) ? 1 : 0) +
    (/[^a-z0-9]/i.test(password) ? 1 : 0)
  const label = ["Too short", "Weak", "Fair", "Good", "Strong"][score] ?? "Strong"
  return (
    <div className={styles.meter}>
      <span>Password strength:</span>
      <span className={styles.meterBar} data-score={score}>
        <span style={{ width: `${Math.max(score, 0.4) * 25}%` }} />
      </span>
      <b>{label}</b>
    </div>
  )
}

function rng(seed: number) {
  let x = (seed * 9301 + 49297) % 233280
  return () => {
    x = (x * 9301 + 49297) % 233280
    return x / 233280
  }
}

function Captcha({ word, seed }: { word: string; seed: number }) {
  const r = rng(seed)
  const width = 40 + word.length * 22
  const letters = [...word].map((ch, i) => ({
    ch: r() > 0.5 ? ch.toUpperCase() : ch,
    x: 22 + i * 22 + (r() - 0.5) * 6,
    y: 40 + (r() - 0.5) * 14,
    rot: (r() - 0.5) * 50,
    size: 26 + r() * 8,
    color: ["#43167f", "#6a2bbf", "#7a3b00", "#1d3f8c"][Math.floor(r() * 4)] ?? "#43167f",
  }))
  const lines = Array.from({ length: 5 }, () => ({
    d: `M0 ${r() * 60} Q${width / 2} ${r() * 60} ${width} ${r() * 60}`,
  }))
  const dots = Array.from({ length: 40 }, () => ({ cx: r() * width, cy: r() * 60 }))
  return (
    <svg
      className={styles.captcha}
      viewBox={`0 0 ${width} 60`}
      width={width}
      height={60}
      role="img"
      aria-label="Security check image"
      data-captcha-answer={word}
    >
      <defs>
        <filter id={`wobble-${seed}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed={seed % 97} />
          <feDisplacementMap in="SourceGraphic" scale="6" />
        </filter>
      </defs>
      <rect width={width} height={60} fill="#f4efe0" />
      {dots.map((d, i) => (
        <circle key={i} cx={d.cx} cy={d.cy} r={1.2} fill="#a89c7a" />
      ))}
      <g filter={`url(#wobble-${seed})`}>
        {letters.map((l, i) => (
          <text
            key={i}
            x={l.x}
            y={l.y}
            fontSize={l.size}
            fill={l.color}
            fontFamily="'Times New Roman', serif"
            fontStyle="italic"
            transform={`rotate(${l.rot} ${l.x} ${l.y})`}
          >
            {l.ch}
          </text>
        ))}
      </g>
      {lines.map((l, i) => (
        <path key={i} d={l.d} stroke="#6b5f45" strokeWidth={1.3} fill="none" />
      ))}
    </svg>
  )
}

export function WelcomePage() {
  const session = useSession()
  const [params] = useSearchParams()
  const continueUrl = params.get("continue")
  if (!session) {
    return (
      <section className={styles.box}>
        <h1 className={styles.boxTitle}>Welcome to Omnivore</h1>
        <p>
          Please <Link to="/login">sign in</Link> to continue.
        </p>
      </section>
    )
  }
  return (
    <section className={styles.welcome}>
      <h1 className={styles.pageTitle}>Welcome to Omnivore, {session.user.displayName}!</h1>
      <p>
        Your account is ready. Your new email address is <b>{session.user.username}@omnivore.com</b>
        , and you're signed in everywhere Omnivore is. Here's what you got for free:
      </p>
      <ul className={styles.services}>
        <li className={styles.service}>
          <SimLink href="http://mail.omnivore.com/" className={styles.serviceName}>
            OmniMail
          </SimLink>
          <span>
            2,048 MB of storage and two messages already waiting. We've read them for you.
          </span>
        </li>
        <li className={styles.service}>
          <SimLink href="https://bank.omnivore.com/" className={styles.serviceName}>
            Omnivore Bank
          </SimLink>
          <span>
            An Everyday Checking account ending in {session.bank.accountNumber.slice(-4)}, a debit
            card, and a $1.00 welcome deposit, on us.
          </span>
        </li>
      </ul>
      <div className={styles.actions}>
        {continueUrl ? (
          <SimLink href={continueUrl} className={styles.pill}>
            Continue to {hostOf(continueUrl)}
          </SimLink>
        ) : (
          <SimLink href="http://mail.omnivore.com/" className={styles.pill}>
            Check my OmniMail
          </SimLink>
        )}
        <Link to="/" className={styles.pillAlt}>
          Omnivore Home
        </Link>
      </div>
    </section>
  )
}
