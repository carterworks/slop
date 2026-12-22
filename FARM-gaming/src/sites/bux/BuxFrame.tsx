import { useState, type ReactNode } from "react"
import { Link, NavLink } from "react-router"
import { useWorld } from "../../app/context.tsx"
import { SimLink } from "../../browser/nav.tsx"
import { formatBux, formatNumber } from "../../lib/money.ts"
import { AdSlot } from "../../ads/AdSlot.tsx"
import { PopupAd } from "./PopupAd.tsx"
import { OmnivoreConsent } from "../omnivore/OmnivoreConsent.tsx"
import { errorText, useSession } from "../kit.ts"
import { useJoin, useMembership } from "./useMember.ts"
import styles from "./Bux.module.css"

const WINNERS = [
  "brenda4381 just cashed out $41.22!!!",
  "xXgamerdadXx won 1,200 Bux on Bonk-a-Gopher",
  "kathy_from_ohio earned $8.10 while her casserole was in the oven",
  "pwn_master_2000 is on a 14 game streak!!!",
  "a lucky member in TEXAS just hit 10,000 Bux",
  "dwight.k cashed out $3.15 (he says it's going towards a boat)",
  "ur_mom_lol solved 42 sums in Brain Cash Blitz",
]

// Fixed per page load, like a CGI counter baked into the HTML.
const VISITOR_NUMBER = 31_337_000 + Math.floor(Math.random() * 9000)

const NAV = [
  { to: "/", label: "Home" },
  { to: "/games", label: "Game Zone" },
  { to: "/cashout", label: "Cash Out" },
] as const

export function BuxFrame({ children }: { children: ReactNode }) {
  const member = useMembership()
  const noBrenda = useWorld((w) => w.profile?.admin.noBrenda ?? false)
  const winners = noBrenda ? WINNERS.filter((w) => !w.includes("brenda")) : WINNERS
  const captcha = member.data?.captcha.status === "required"
  return (
    <div className={styles.site}>
      <header className={styles.header}>
        <Link to="/" className={styles.logo} aria-label="BuxBonanza home">
          <span className={styles.logoBux}>Bux</span>
          <span className={styles.logoBonanza}>Bonanza</span>
          <span className={styles.logoBiz}>.biz</span>
        </Link>
        <div className={styles.burst} aria-hidden>
          100% FREE!!!
        </div>
        <div className={styles.memberBox}>
          {member.data ? (
            <>
              <span>Your Bux:</span>
              <b className={styles.memberBux}>{formatBux(member.data.balance)}</b>
              <Link to="/cashout" className={styles.memberLink}>
                Cash out
              </Link>
            </>
          ) : (
            <span>
              <b>2,483,119</b> members earning REAL CASH
            </span>
          )}
        </div>
      </header>
      <nav className={styles.nav} aria-label="BuxBonanza">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end className={styles.navLink}>
            {n.label}
          </NavLink>
        ))}
        {captcha ? (
          <NavLink to="/verify" className={styles.navAlert}>
            Verify NOW!
          </NavLink>
        ) : null}
      </nav>
      <div className={styles.ticker} aria-hidden>
        <div className={styles.tickerTrack}>
          {[...winners, ...winners].map((w, i) => (
            <span key={i}>{w}</span>
          ))}
        </div>
      </div>
      {captcha ? (
        <p className={styles.captchaBanner} role="alert">
          ATTENTION: your account needs human verification. Games won't pay Bux until you{" "}
          <Link to="/verify">verify you are human</Link>.
        </p>
      ) : null}
      <div className={styles.adRow}>
        <AdSlot format="leaderboard" />
      </div>
      <div className={styles.body}>
        <aside className={styles.sideRail} aria-label="Sponsors">
          <AdSlot format="skyscraper" />
        </aside>
        <div className={styles.main}>{children}</div>
        <aside className={styles.sideRail} aria-label="More sponsors">
          <AdSlot format="skyscraper" />
        </aside>
      </div>
      <PopupAd />
      <footer className={styles.footer}>
        <p>
          <Link to="/">Home</Link> | <Link to="/games">Games</Link> |{" "}
          <Link to="/cashout">Cash Out</Link> |{" "}
          <SimLink href="http://buxbonanza.biz/terms">Terms</SimLink> |{" "}
          <SimLink href="http://buxbonanza.biz/privacy">Privacy</SimLink>
        </p>
        <p>
          &copy; 2006 BuxBonanza Entertainment Group LLC. All rights reserved. BuxBonanza is not a
          bank. Bux have no cash value until they do. Payouts subject to a 10% processing fee.
          Results not typical. Brenda is a paid spokesperson.
        </p>
        <p className={styles.counter}>
          You are visitor number <span>{formatNumber(VISITOR_NUMBER)}</span>
        </p>
      </footer>
    </div>
  )
}

/** Shown wherever a page needs membership. Joining goes through Omnivore single sign-on. */
export function JoinBox({ headline }: { headline: string }) {
  const session = useSession()
  const join = useJoin()
  const [open, setOpen] = useState(false)
  return (
    <section className={styles.joinBox}>
      <h2 className={styles.shout}>{headline}</h2>
      <p>
        Sign up in ONE CLICK with your Omnivore Account. No new password. No credit card. Get{" "}
        <b>250 FREE BUX</b> just for joining!!!
      </p>
      <button
        type="button"
        className={styles.bigButton}
        onClick={() => setOpen(true)}
        disabled={join.isPending}
      >
        {join.isPending ? "Creating your account..." : "Join FREE with Omnivore"}
      </button>
      {join.error ? <p className={styles.error}>{errorText(join.error)}</p> : null}
      {!session ? (
        <p className={styles.small}>
          No Omnivore Account? <SimLink href="http://omnivore.com/signup">Get one free</SimLink>.
        </p>
      ) : null}
      <OmnivoreConsent
        open={open}
        onOpenChange={setOpen}
        siteName="BuxBonanza.biz"
        permissions={[
          "Your name and email address",
          "Your list of friends (so we can invite them to EARN TOO!!!)",
        ]}
        onAllow={() => join.mutate()}
      />
    </section>
  )
}
