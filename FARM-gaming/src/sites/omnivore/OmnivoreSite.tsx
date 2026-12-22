import "@fontsource/pt-sans/400.css"
import "@fontsource/pt-sans/700.css"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Result } from "effect"
import { useState, type FormEvent } from "react"
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router"
import { SimLink, useTab } from "../../browser/nav.tsx"
import type { Profile } from "../../world/types.ts"
import { errorText, useHasAccount, useSession, useSiteMutation } from "../kit.ts"
import { AccountList } from "./AccountList.tsx"
import { useAccounts } from "./accounts.ts"
import { HOST, hostOf, longDate, signInCommand } from "./shared.ts"
import { SignupPage, WelcomePage } from "./SignupPage.tsx"
import styles from "./OmnivoreSite.module.css"

export default function OmnivoreSite() {
  return (
    <div className={styles.site}>
      <Header />
      <div className={styles.main}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </div>
      <Footer />
    </div>
  )
}

function Logo() {
  return (
    <span className={styles.logo}>
      <span className={styles.logoWord}>Omnivore</span>
      <span className={styles.beta}>beta</span>
      <span className={styles.logoReflection} aria-hidden="true">
        Omnivore
      </span>
    </span>
  )
}

function Header() {
  const session = useSession()
  const { pathname } = useLocation()
  const signOut = useSiteMutation(HOST, "signOut", () => ({ type: "signOut" }))
  return (
    <header className={styles.header}>
      <div className={styles.headerTop}>
        <Link to="/" className={styles.logoLink} aria-label="Omnivore home">
          <Logo />
        </Link>
        <div className={styles.userBar}>
          {session ? (
            <>
              <span>
                Hi, <b>{session.user.displayName}</b>
              </span>
              <span className={styles.userLinks}>
                <Link to="/account">My Account</Link>
                {" | "}
                <button
                  type="button"
                  className={styles.linkButton}
                  disabled={signOut.isPending}
                  onClick={() => signOut.mutate()}
                >
                  {signOut.isPending ? "Signing out..." : "Sign out"}
                </button>
              </span>
            </>
          ) : (
            <span className={styles.userLinks}>
              <Link to="/login">Sign in</Link>
              {" | "}
              <Link to="/signup">Sign up</Link>
            </span>
          )}
        </div>
      </div>
      <nav className={styles.tabs} aria-label="Omnivore services">
        <Link to="/" className={styles.tab} aria-current={pathname === "/" ? "page" : undefined}>
          Home
        </Link>
        <SimLink href="http://mail.omnivore.com/" className={styles.tab}>
          OmniMail
        </SimLink>
        <SimLink href="https://bank.omnivore.com/" className={styles.tab}>
          Bank
        </SimLink>
        <SimLink href="http://search.fetch.com/" className={styles.tab}>
          Search
        </SimLink>
        <Link
          to="/account"
          className={styles.tab}
          aria-current={pathname === "/account" ? "page" : undefined}
        >
          My Account
        </Link>
      </nav>
    </header>
  )
}

function Footer() {
  return (
    <footer className={styles.footer}>
      <p>
        &copy;2006 Omnivore Inc. | <Link to="/privacy">Privacy Policy</Link> |{" "}
        <Link to="/privacy">Terms of Service</Link> |{" "}
        <SimLink href="http://search.fetch.com/?q=omnivore+jobs">Jobs</SimLink> |{" "}
        <SimLink href="http://search.fetch.com/?q=advertise+on+omnivore">Advertise with Us</SimLink>
      </p>
      <p className={styles.footerNote}>
        Omnivore is in beta. Every click you make helps us build a better Omnivore.
      </p>
    </footer>
  )
}

/* Home */

function HomePage() {
  const session = useSession()
  return (
    <div className={styles.portal}>
      <div className={styles.portalMain}>
        {session ? <Dashboard profile={session} /> : <Hero />}
      </div>
      <aside className={styles.widgets} aria-label="Your Omnivore widgets">
        <WeatherWidget />
        <HoroscopeWidget />
        <TopSearchesWidget />
      </aside>
    </div>
  )
}

function Hero() {
  return (
    <section className={styles.hero}>
      <h1 className={styles.heroTitle}>
        One account for your mail, your money and everything else about you.
      </h1>
      <p className={styles.heroText}>
        Sign up once and Omnivore remembers everything for you: your mail, your bank account, and
        every site you sign in to.
      </p>
      <div className={styles.actions}>
        <Link to="/signup" className={styles.pill}>
          Sign up, it's free
        </Link>
        <Link to="/login" className={styles.pillAlt}>
          Sign in
        </Link>
      </div>
      <ul className={styles.features}>
        <li>OmniMail: 2,048 MB of free storage, with ads matched to every message you read.</li>
        <li>Omnivore Bank: free checking and a debit card, right next to your inbox.</li>
        <li>
          Sign in with Omnivore: one purple button on partner sites across the web, so we can say
          hello wherever you go.
        </li>
      </ul>
    </section>
  )
}

function greeting(now: Date) {
  const h = now.getHours()
  if (h < 5) return "You're up late"
  if (h < 12) return "Good morning"
  if (h < 18) return "Good afternoon"
  return "Good evening"
}

function Dashboard({ profile }: { profile: Profile }) {
  const [now] = useState(() => new Date())
  const unread = profile.mail.filter((m) => m.folder === "inbox" && !m.read).length
  return (
    <section className={styles.dashboard}>
      <h1 className={styles.greeting}>
        {greeting(now)}, {profile.user.displayName}.
      </h1>
      <p className={styles.muted}>
        You're signed in as <b>{profile.user.username}@omnivore.com</b>.
      </p>
      <ul className={styles.services}>
        <li className={styles.service}>
          <SimLink href="http://mail.omnivore.com/" className={styles.serviceName}>
            OmniMail
          </SimLink>
          <span>
            {unread === 0
              ? "No new messages. We'll keep watching for you."
              : `You have ${unread} unread ${unread === 1 ? "message" : "messages"}.`}
          </span>
        </li>
        <li className={styles.service}>
          <SimLink href="https://bank.omnivore.com/" className={styles.serviceName}>
            Omnivore Bank
          </SimLink>
          <span>Check your balance, view statements and see your debit card.</span>
        </li>
        <li className={styles.service}>
          <Link to="/account" className={styles.serviceName}>
            My Account
          </Link>
          <span>Your profile, connected sites and everything we've learned about you.</span>
        </li>
      </ul>
    </section>
  )
}

function WeatherWidget() {
  return (
    <section className={styles.widget}>
      <h2 className={styles.widgetTitle}>Local Weather</h2>
      <div className={styles.weather}>
        <svg viewBox="0 0 48 36" width="48" height="36" aria-hidden="true">
          <circle cx="16" cy="14" r="9" fill="#ffc23d" />
          <ellipse cx="28" cy="24" rx="16" ry="9" fill="#dfe6f2" stroke="#9fb0cc" />
          <rect x="20" y="21" width="16" height="5" rx="1" fill="#8a96a8" />
          <circle cx="23" cy="23.5" r="0.9" fill="#3f3" />
          <circle cx="26" cy="23.5" r="0.9" fill="#3f3" />
        </svg>
        <div>
          <b className={styles.temp}>56&deg;F</b>
          <div>Partly cloudy</div>
        </div>
      </div>
      <p className={styles.widgetNote}>
        We found your neighborhood from your IP address, so you never have to type a ZIP code.
      </p>
    </section>
  )
}

const HOROSCOPES = [
  ["Aries", "A stranger will email you about money. Open it. Fortune favors the curious."],
  ["Taurus", "Today is a good day to defragment. Your hard drive and your feelings both."],
  [
    "Gemini",
    "Someone close to you is about to forward you a chain letter. Do not break the chain.",
  ],
  ["Cancer", "Your lucky number is 56k. Your lucky color is the blue of a crashed computer."],
  ["Leo", "You will find something you lost. It was in your Bulk Mail folder."],
  ["Virgo", "Avoid clicking the monkey in banner ads. The monkey cannot be punched."],
  ["Libra", "Balance is everything. Check yours at Omnivore Bank."],
  ["Scorpio", "A great fortune awaits you in browser games. Keep playing."],
  ["Sagittarius", "Update your away message. People are wondering where you went."],
  ["Capricorn", "Hard work pays off. Automated work pays off faster."],
  ["Aquarius", "Your Top 8 is a reflection of your soul. Choose wisely."],
  ["Pisces", "Water signs should avoid spilling soda on the keyboard this week."],
] as const

function HoroscopeWidget() {
  const [now] = useState(() => new Date())
  const day = Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000)
  const [sign, text] = HOROSCOPES[day % HOROSCOPES.length] ?? HOROSCOPES[0]
  return (
    <section className={styles.widget}>
      <h2 className={styles.widgetTitle}>Daily Horoscope</h2>
      <p>
        <b>{sign}:</b> {text}
      </p>
      <p className={styles.widgetNote}>
        Not your sign? We picked the one that seemed most like you.
      </p>
    </section>
  )
}

const TOP_SEARCHES = [
  "snakes on a plane",
  "free ringtones",
  "is pluto still a planet",
  "how to make money online fast",
  "download more ram",
  "numa numa guy",
  "what is a blog",
] as const

function TopSearchesWidget() {
  return (
    <section className={styles.widget}>
      <h2 className={styles.widgetTitle}>Top Searches</h2>
      <ol className={styles.searches}>
        {TOP_SEARCHES.map((q) => (
          <li key={q}>
            <SimLink href={`http://search.fetch.com/?q=${encodeURIComponent(q)}`}>{q}</SimLink>
          </li>
        ))}
      </ol>
      <p className={styles.widgetNote}>
        Updated hourly from what people like you are searching for.
      </p>
    </section>
  )
}

/* Sign in */

function LoginPage() {
  const [params] = useSearchParams()
  const continueUrl = params.get("continue")
  const session = useSession()
  const hasAccount = useHasAccount()
  const tab = useTab()
  const navigate = useNavigate()
  const signIn = useSiteMutation(HOST, "signIn", signInCommand)
  const { accounts, switchTo, startNew } = useAccounts()
  const here = accounts.find((a) => a.current)
  const others = accounts.filter((a) => !a.current)
  const [username, setUsername] = useState(() => (here && !here.signedIn ? here.username : ""))
  const [password, setPassword] = useState("")
  const signupHref = continueUrl ? `/signup?continue=${encodeURIComponent(continueUrl)}` : "/signup"

  // A new account is a new save; this one waits on the shelf, signed out.
  const createAccount = () => {
    if (hasAccount) startNew()
    navigate(signupHref)
  }
  const pickAccount = (name: string) => {
    if (Result.isFailure(switchTo(name))) return
    signIn.reset()
    setUsername(name)
    setPassword("")
  }
  const otherAccounts =
    others.length > 0 ? (
      <section className={styles.panel} aria-labelledby="omni-other-accounts">
        <h2 id="omni-other-accounts" className={styles.panelTitle}>
          Other accounts on this computer
        </h2>
        <AccountList
          accounts={others}
          renderAction={(a) => (
            <button
              type="button"
              className={styles.pillAlt}
              onClick={() => pickAccount(a.username)}
            >
              Use {a.displayName}
            </button>
          )}
        />
      </section>
    ) : null

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    signIn.mutate(
      { username, password },
      {
        onSuccess: () => {
          if (continueUrl) tab.open(continueUrl)
          else navigate("/")
        },
      },
    )
  }

  if (session && !signIn.isPending && !signIn.isSuccess) {
    return (
      <section className={styles.box}>
        <h1 className={styles.boxTitle}>You're already signed in</h1>
        <p>
          You're signed in as <b>{session.user.username}@omnivore.com</b>.
        </p>
        <div className={styles.actions}>
          {continueUrl ? (
            <SimLink href={continueUrl} className={styles.pill}>
              Continue
            </SimLink>
          ) : (
            <Link to="/" className={styles.pill}>
              Go to Omnivore Home
            </Link>
          )}
          <button type="button" className={styles.pillAlt} onClick={createAccount}>
            Create a new account
          </button>
        </div>
        {otherAccounts}
      </section>
    )
  }

  const error = errorText(signIn.error)
  return (
    <div className={styles.split}>
      <section className={styles.box}>
        <h1 className={styles.boxTitle}>Sign in to Omnivore</h1>
        {continueUrl ? (
          <p className={styles.muted}>
            You need to sign in to continue to <b>{hostOf(continueUrl)}</b>.
          </p>
        ) : null}
        {accounts.length === 0 ? (
          <p className={styles.notice}>
            We couldn't find an Omnivore Account on this computer.{" "}
            <Link to={signupHref}>Create one</Link>, it only takes a minute.
          </p>
        ) : null}
        <form className={styles.form} onSubmit={onSubmit} noValidate>
          <Field invalid={Boolean(error)}>
            <FieldLabel className={styles.label}>Username</FieldLabel>
            <Input
              className={styles.input}
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              value={username}
              onValueChange={setUsername}
            />
          </Field>
          <Field invalid={Boolean(error)}>
            <FieldLabel className={styles.label}>Password</FieldLabel>
            <Input
              className={styles.input}
              name="password"
              type="password"
              autoComplete="current-password"
              enterKeyHint="go"
              value={password}
              onValueChange={setPassword}
            />
            {error ? (
              <FieldError match className={styles.error}>
                {error}
              </FieldError>
            ) : null}
          </Field>
          <div className={styles.actions}>
            <button type="submit" className={styles.pill} disabled={signIn.isPending}>
              {signIn.isPending ? "Signing in..." : "Sign in"}
            </button>
            <button type="button" className={styles.pillAlt} onClick={createAccount}>
              Create a new account
            </button>
          </div>
          <p className={styles.small}>
            Forgot your password? Don't worry. Omnivore never forgets it.
          </p>
        </form>
        {otherAccounts}
      </section>
      <aside className={styles.sideNote}>
        <h2 className={styles.sideTitle}>New to Omnivore?</h2>
        <p>
          One Omnivore Account gets you OmniMail, Omnivore Bank, and the purple "Sign in with
          Omnivore" button all over the web.
        </p>
        <button type="button" className={styles.pillAlt} onClick={createAccount}>
          Create an account
        </button>
      </aside>
    </div>
  )
}

/* Account */

function AccountPage() {
  const session = useSession()
  const signOut = useSiteMutation(HOST, "signOut", () => ({ type: "signOut" }))
  const { accounts, switchTo, startNew } = useAccounts()
  const navigate = useNavigate()
  if (!session) {
    return (
      <section className={styles.box}>
        <h1 className={styles.boxTitle}>My Account</h1>
        <p>Please sign in to see your account settings.</p>
        <div className={styles.actions}>
          <Link
            to={`/login?continue=${encodeURIComponent("http://omnivore.com/account")}`}
            className={styles.pill}
          >
            Sign in
          </Link>
        </div>
      </section>
    )
  }
  const { user, bux, farm } = session
  return (
    <div className={styles.account}>
      <h1 className={styles.pageTitle}>My Account</h1>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Personal information</h2>
        <dl className={styles.facts}>
          <dt>Name</dt>
          <dd>{user.displayName}</dd>
          <dt>Omnivore ID</dt>
          <dd>{user.username}</dd>
          <dt>Email address</dt>
          <dd>{user.username}@omnivore.com</dd>
          <dt>Member since</dt>
          <dd>
            <time dateTime={new Date(user.createdAt).toISOString()}>
              {longDate.format(user.createdAt)}
            </time>
          </dd>
          <dt>Password</dt>
          <dd>
            {"*".repeat(user.password.length)}{" "}
            <span className={styles.muted}>
              (stored safely with us, so you'll never need to change it)
            </span>
          </dd>
        </dl>
      </section>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Omnivore services</h2>
        <ul className={styles.plainList}>
          <li>
            <SimLink href="http://mail.omnivore.com/">OmniMail</SimLink>: {session.mail.length}{" "}
            {session.mail.length === 1 ? "message" : "messages"}
          </li>
          <li>
            <SimLink href="https://bank.omnivore.com/">Omnivore Bank</SimLink>: Everyday Checking
            ending in {session.bank.accountNumber.slice(-4)}
          </li>
        </ul>
      </section>
      <section className={styles.panel}>
        <h2 className={styles.panelTitle}>Connected sites</h2>
        {bux || farm ? (
          <ul className={styles.connected}>
            {bux ? (
              <li>
                <SimLink href="http://buxbonanza.biz/">BuxBonanza.biz</SimLink>
                <span className={styles.muted}>
                  Connected{" "}
                  <time dateTime={new Date(bux.joinedAt).toISOString()}>
                    {longDate.format(bux.joinedAt)}
                  </time>
                  . Can see your name, email address
                  {bux.bankLinked ? " and Omnivore Bank account number" : ""}.
                </span>
              </li>
            ) : null}
            {farm ? (
              <li>
                <SimLink href="http://b0tfarm.tk/">b0tfarm.tk</SimLink>
                <span className={styles.muted}>
                  Can charge your Omnivore Bank debit card instantly, no questions asked.
                </span>
              </li>
            ) : null}
          </ul>
        ) : (
          <p className={styles.muted}>
            You haven't used "Sign in with Omnivore" anywhere yet. When you do, those sites will be
            listed here.
          </p>
        )}
      </section>
      <section className={styles.panel} aria-labelledby="omni-accounts">
        <h2 id="omni-accounts" className={styles.panelTitle}>
          Accounts on this computer
        </h2>
        <p className={styles.muted}>
          Omnivore remembers everyone who signs in on this computer, so switching takes one click.
        </p>
        <AccountList
          accounts={accounts}
          renderAction={(a) =>
            a.current ? (
              <span className={styles.accountHere}>Signed in now</span>
            ) : (
              <button
                type="button"
                className={styles.pillAlt}
                onClick={() => {
                  if (Result.isSuccess(switchTo(a.username))) navigate("/login")
                }}
              >
                Switch to {a.displayName}
              </button>
            )
          }
        />
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.pillAlt}
            onClick={() => {
              startNew()
              navigate("/signup")
            }}
          >
            Add another account
          </button>
        </div>
      </section>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.pillAlt}
          disabled={signOut.isPending}
          onClick={() => signOut.mutate()}
        >
          {signOut.isPending ? "Signing out..." : "Sign out of all Omnivore services"}
        </button>
      </div>
    </div>
  )
}

/* Odds and ends */

function PrivacyPage() {
  return (
    <section className={styles.prose}>
      <h1 className={styles.pageTitle}>Privacy Policy and Terms of Service</h1>
      <p>Omnivore respects your privacy. That's why we keep it somewhere safe: on our servers.</p>
      <p>
        We collect what you type, what you click, what you read and how long you read it. That lets
        us show you ads so relevant they feel like advice from a friend.
      </p>
      <p>
        When you earn money at a partner site, Omnivore is told the amount, the hour and how well
        you played, and is happy to be the first to congratulate you. We will not tell your bank. We
        are your bank.
      </p>
      <p>
        By using Omnivore, you agree to these terms and to any terms we add later. We'll email you
        when they change, and we'll know when you've read it.
      </p>
      <p>
        <Link to="/">Return to Omnivore Home</Link>
      </p>
    </section>
  )
}

function NotFound() {
  return (
    <section className={styles.box}>
      <h1 className={styles.boxTitle}>We couldn't find that page</h1>
      <p>It may have been moved or renamed. We've made a note of what you were looking for.</p>
      <p>
        <Link to="/">Return to Omnivore Home</Link>
      </p>
    </section>
  )
}
