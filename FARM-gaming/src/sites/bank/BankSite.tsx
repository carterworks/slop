import { simDateFormat } from "../../lib/simdate.ts"
import "@fontsource/gelasio/400.css"
import "@fontsource/gelasio/700.css"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { useState } from "react"
import { Link, Route, Routes, useLocation } from "react-router"
import { SimLink } from "../../browser/nav.tsx"
import { formatCents } from "../../lib/money.ts"
import type { Bank, Transaction } from "../../world/types.ts"
import { useSession, useSiteMutation, useSiteQuery } from "../kit.ts"
import styles from "./BankSite.module.css"

const HOST = "bank.omnivore.com"
const SIGN_IN_URL = "http://omnivore.com/login?continue=https://bank.omnivore.com/"

const shortDate = simDateFormat("en-US", {
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
})
const longDate = simDateFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
})

const mask = (n: string) => `XXXXXX${n.slice(-4)}`

export default function BankSite() {
  const session = useSession()
  return (
    <div className={styles.site}>
      <Header signedIn={session !== null} name={session?.user.displayName ?? null} />
      <div className={styles.main}>
        {session ? (
          <Routes>
            <Route path="/" element={<SummaryPage />} />
            <Route path="/card" element={<CardPage />} />
            <Route path="/statements" element={<StatementsPage />} />
            <Route path="*" element={<SummaryPage />} />
          </Routes>
        ) : (
          <SignedOut />
        )}
      </div>
      <FinePrint />
    </div>
  )
}

function Crest() {
  return (
    <svg className={styles.crest} viewBox="0 0 40 44" width="40" height="44" aria-hidden="true">
      <path
        d="M20 1 L38 7 V20 C38 32 30 39 20 43 C10 39 2 32 2 20 V7 Z"
        fill="#123a63"
        stroke="#d9c27a"
        strokeWidth="2"
      />
      <path d="M9 17 L20 10 L31 17 Z" fill="#d9c27a" />
      <rect x="11" y="19" width="3" height="10" fill="#d9c27a" />
      <rect x="18.5" y="19" width="3" height="10" fill="#d9c27a" />
      <rect x="26" y="19" width="3" height="10" fill="#d9c27a" />
      <rect x="9" y="30" width="22" height="2.5" fill="#d9c27a" />
    </svg>
  )
}

function Header({ signedIn, name }: { signedIn: boolean; name: string | null }) {
  const { pathname } = useLocation()
  const signOut = useSiteMutation(HOST, "signOut", () => ({ type: "signOut" }))
  const [today] = useState(() => new Date())
  const nav = [
    { to: "/", label: "Account Summary" },
    { to: "/statements", label: "Statements" },
    { to: "/card", label: "Debit Card" },
  ]
  return (
    <header className={styles.header}>
      <div className={styles.headerTop}>
        <Link to="/" className={styles.brand} aria-label="Omnivore Bank home">
          <Crest />
          <span className={styles.brandText}>
            <span className={styles.brandName}>Omnivore Bank</span>
            <span className={styles.brandMotto}>Established in Fiscal Year 2005</span>
          </span>
        </Link>
        {signedIn ? (
          <div className={styles.session}>
            <span>Welcome, {name}</span>
            <time className={styles.sessionDate} dateTime={new Date(today).toISOString()}>
              {longDate.format(today)}
            </time>
            <button
              type="button"
              className={styles.signOut}
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
            >
              {signOut.isPending ? "Signing off..." : "Sign Off"}
            </button>
          </div>
        ) : null}
      </div>
      {signedIn ? (
        <nav className={styles.nav} aria-label="Online Banking">
          {nav.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              className={styles.navItem}
              aria-current={pathname === n.to ? "page" : undefined}
            >
              {n.label}
            </Link>
          ))}
          <SimLink href="http://omnivore.com/account" className={styles.navItem}>
            Omnivore Account
          </SimLink>
        </nav>
      ) : null}
    </header>
  )
}

/* Signed out */

function SignedOut() {
  return (
    <div className={styles.signedOut}>
      <section className={styles.signInBox} aria-labelledby="bank-signin">
        <h1 id="bank-signin" className={styles.boxTitle}>
          Online Banking Sign On
        </h1>
        <div className={styles.boxBody}>
          <p>
            Access to Online Banking is provided through your Omnivore Account. Passwords are held
            by Omnivore, Inc., an affiliate of Omnivore Bank, N.A., under Data Custody Agreement
            14-C.
          </p>
          <SimLink href={SIGN_IN_URL} className={styles.button}>
            Sign in with your Omnivore Account
          </SimLink>
          <SecurityImage />
          <p className={styles.small}>
            Don't have an account?{" "}
            <SimLink href="http://omnivore.com/signup">Open one with Omnivore</SimLink>. Everyday
            Checking requires no minimum opening deposit.
          </p>
        </div>
      </section>
      <section className={styles.notices}>
        <h2 className={styles.sectionTitle}>Security Notices</h2>
        <ul className={styles.noticeList}>
          <li>
            Omnivore Bank will never request your password by email, telephone or facsimile. Forward
            suspicious messages by post to the Fraud Prevention Unit within 10 business days.
          </li>
          <li>
            Before signing on, confirm that the padlock icon appears in your browser and that it is
            closed. An open padlock must be reported to the Fraud Prevention Unit.
          </li>
          <li>
            Online Banking is available 24 hours a day, except during scheduled maintenance: Sundays
            2:00 a.m. to 6:00 a.m., Tuesdays 11:15 a.m. to 11:40 a.m., and the second Thursday of
            each month.
          </li>
        </ul>
      </section>
    </div>
  )
}

function SecurityImage() {
  return (
    <figure className={styles.securityImage}>
      <svg viewBox="0 0 96 72" width="96" height="72" role="img" aria-label="A small sailboat">
        <rect width="96" height="72" fill="#cfe3f2" />
        <rect y="50" width="96" height="22" fill="#4f7fa8" />
        <path d="M48 10 L48 48 L22 48 Z" fill="#fff" stroke="#7d8b97" />
        <path d="M50 16 L50 48 L70 48 Z" fill="#f3e3b0" stroke="#7d8b97" />
        <path d="M20 50 L76 50 L68 58 L28 58 Z" fill="#7a3b1c" />
      </svg>
      <figcaption>
        <b>Your security image</b>
        <br />
        Confirm that the sailboat appears before entering any information. The sailboat is assigned
        to all customers. Requests for a different image are processed in the order received.
      </figcaption>
    </figure>
  )
}

/* Summary */

function useBank() {
  return useSiteQuery(HOST, "summary", (w) => w.profile?.bank ?? null)
}

function Loading() {
  return (
    <p className={styles.loading}>
      <output>Loading your accounts...</output>
    </p>
  )
}

function SummaryPage() {
  const bank = useBank()
  if (bank.data === undefined) return <Loading />
  if (bank.data === null)
    return <p>No deposit accounts are associated with this Omnivore Account.</p>
  const b = bank.data
  return (
    <div className={styles.summary}>
      <h1 className={styles.pageTitle}>Account Summary</h1>
      {bank.isFetching ? <output className={styles.refreshing}>Updating...</output> : null}
      <table className={styles.accounts}>
        <caption className={styles.caption}>Deposit Accounts</caption>
        <thead>
          <tr>
            <th scope="col">Account</th>
            <th scope="col">Account Number</th>
            <th scope="col" className={styles.num}>
              Available Balance
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <Link to="/statements">Everyday Checking</Link>
            </td>
            <td className={styles.mono}>{mask(b.accountNumber)}</td>
            <td className={styles.num}>
              <b className={styles.balance}>{formatCents(b.balance)}</b>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              Total Deposit Accounts
            </th>
            <td className={styles.num}>
              <b>{formatCents(b.balance)}</b>
            </td>
          </tr>
        </tfoot>
      </table>

      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>Recent Transactions</h2>
        <Link to="/statements">View full history</Link>
      </div>
      <Ledger transactions={b.transactions.slice(0, 8)} label="Recent transactions" />

      <aside className={styles.promo}>
        <h2 className={styles.promoTitle}>Have you considered a Savings Account?</h2>
        <p>
          Everyday Savings earns 0.01% APY, compounded annually on the first business day of the
          fiscal year. Savings accounts must be opened in person at a branch. Branch locations will
          be announced.
        </p>
      </aside>
    </div>
  )
}

function Ledger({ transactions, label }: { transactions: readonly Transaction[]; label: string }) {
  if (transactions.length === 0) {
    return <p className={styles.empty}>There are no transactions to display for this period.</p>
  }
  return (
    <div className={styles.ledgerWrap}>
      <table className={styles.ledger} aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Description</th>
            <th scope="col" className={styles.num}>
              Amount
            </th>
            <th scope="col" className={styles.num}>
              Balance
            </th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((t) => (
            <tr key={t.id}>
              <td className={styles.date}>
                <time dateTime={new Date(t.at).toISOString()}>{shortDate.format(t.at)}</time>
              </td>
              <td className={styles.desc}>{t.description}</td>
              <td className={styles.num} data-debit={t.amount < 0 || undefined}>
                {t.amount < 0
                  ? `-${formatCents(-t.amount as typeof t.amount)}`
                  : formatCents(t.amount)}
              </td>
              <td className={styles.num}>{formatCents(t.balanceAfter)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* Statements */

type Filter = "all" | "deposits" | "purchases"

const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: "all", label: "All Transactions" },
  { id: "deposits", label: "Deposits" },
  { id: "purchases", label: "Purchases" },
]

const matches = (f: Filter, t: Transaction) =>
  f === "all" ? true : f === "deposits" ? t.amount >= 0 : t.amount < 0

function StatementsPage() {
  const bank = useBank()
  const [filter, setFilter] = useState<Filter>("all")
  if (bank.data === undefined) return <Loading />
  if (bank.data === null)
    return <p>No deposit accounts are associated with this Omnivore Account.</p>
  const b = bank.data
  return (
    <div>
      <h1 className={styles.pageTitle}>Statements and Transaction History</h1>
      <p className={styles.small}>
        Everyday Checking {mask(b.accountNumber)}. Transactions are listed newest first. Online
        history is limited to the 200 most recent transactions. Earlier records may be requested on
        Form 7-R (Archive Retrieval, $12.00 per transaction; allow 6 to 8 weeks).
      </p>
      <Tabs
        value={filter}
        onValueChange={(v) => {
          if (v) setFilter(v)
        }}
      >
        <TabsList className={styles.tabList} aria-label="Filter transactions">
          {FILTERS.map((f) => (
            <TabsTab key={f.id} value={f.id} className={styles.tab}>
              {f.label}
            </TabsTab>
          ))}
        </TabsList>
        {FILTERS.map((f) => (
          <TabsPanel key={f.id} value={f.id} className={styles.tabPanel}>
            <Ledger transactions={b.transactions.filter((t) => matches(f.id, t))} label={f.label} />
            <Totals bank={b} filter={f.id} />
          </TabsPanel>
        ))}
      </Tabs>
    </div>
  )
}

function Totals({ bank, filter }: { bank: Bank; filter: Filter }) {
  const shown = bank.transactions.filter((t) => matches(filter, t))
  const deposits = shown.filter((t) => t.amount >= 0).reduce((s, t) => s + t.amount, 0)
  const purchases = shown.filter((t) => t.amount < 0).reduce((s, t) => s - t.amount, 0)
  return (
    <dl className={styles.totals}>
      <dt>Total deposits shown</dt>
      <dd>{formatCents(deposits as Bank["balance"])}</dd>
      <dt>Total purchases shown</dt>
      <dd data-debit={purchases > 0 || undefined}>{formatCents(purchases as Bank["balance"])}</dd>
      <dt>Current balance</dt>
      <dd>
        <b>{formatCents(bank.balance)}</b>
      </dd>
    </dl>
  )
}

/* Card */

const groupCard = (n: string) => n.replace(/(\d{4})(?=\d)/g, "$1 ")

function CardPage() {
  const bank = useBank()
  const [showCvv, setShowCvv] = useState(false)
  const session = useSession()
  if (bank.data === undefined) return <Loading />
  if (bank.data === null)
    return <p>No deposit accounts are associated with this Omnivore Account.</p>
  const b = bank.data
  return (
    <div className={styles.cardPage}>
      <h1 className={styles.pageTitle}>Omnivore Bank Debit Card</h1>
      <div className={styles.cardLayout}>
        <figure className={styles.card} aria-label="Your debit card">
          <div className={styles.cardTop}>
            <span className={styles.cardBank}>Omnivore Bank</span>
            <span className={styles.cardKind}>DEBIT</span>
          </div>
          <span className={styles.chip} aria-hidden="true" />
          <div className={styles.cardNumber}>{groupCard(b.cardNumber)}</div>
          <div className={styles.cardBottom}>
            <div>
              <span className={styles.cardLabel}>VALID THRU</span> {b.cardExpiry}
            </div>
            <div className={styles.cardName}>{session?.user.displayName.toUpperCase()}</div>
          </div>
          <span className={styles.cardNetwork} aria-hidden="true">
            <span />
            <span />
          </span>
        </figure>
        <table className={styles.details}>
          <caption className={styles.caption}>Card Details</caption>
          <tbody>
            <tr>
              <th scope="row">Card number</th>
              <td className={styles.mono}>{groupCard(b.cardNumber)}</td>
            </tr>
            <tr>
              <th scope="row">Expiration date</th>
              <td className={styles.mono}>{b.cardExpiry}</td>
            </tr>
            <tr>
              <th scope="row">Security code (CVV)</th>
              <td>
                <span className={styles.mono}>{showCvv ? b.cardCvv : "***"}</span>{" "}
                <button
                  type="button"
                  className={styles.smallButton}
                  aria-pressed={showCvv}
                  onClick={() => setShowCvv((s) => !s)}
                >
                  {showCvv ? "Hide" : "Show"}
                </button>
              </td>
            </tr>
            <tr>
              <th scope="row">Linked account</th>
              <td>Everyday Checking {mask(b.accountNumber)}</td>
            </tr>
            <tr>
              <th scope="row">Daily purchase limit</th>
              <td>Your available balance</td>
            </tr>
            <tr>
              <th scope="row">Status</th>
              <td>Active</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className={styles.small}>
        Your card may be used wherever debit cards are accepted online. To report a lost or stolen
        card, mail a signed letter to the Card Services Department and enclose the card.
      </p>
    </div>
  )
}

function FinePrint() {
  return (
    <footer className={styles.footer}>
      <p className={styles.footerLinks}>
        <SimLink href="http://omnivore.com/">Omnivore Home</SimLink> |{" "}
        <SimLink href="http://omnivore.com/privacy">Privacy &amp; Security</SimLink> |{" "}
        <SimLink href="http://search.fetch.com/?q=omnivore+bank+rates">Rates</SimLink> |{" "}
        <SimLink href="http://search.fetch.com/?q=omnivore+bank+careers">Careers</SimLink> |{" "}
        <SimLink href="http://omnivore.com/privacy">Terms of Use</SimLink>
      </p>
      <p>
        Omnivore Bank, N.A. Member FDIC (Fictional Deposit Insurance Corporation). Deposits are
        insured up to $250.00 per depositor. Equal Housing Lender. Omnivore Bank does not currently
        offer loans.
      </p>
      <p>
        Selected fees: Paper Statement Nostalgia Fee, $4.00 per month. Balance Inquiry by Telephone,
        $1.50. Signature Verification Fee, $0.75 per signature. Dormant Account Maintenance Fee,
        $3.00 per month after one day of inactivity.
      </p>
      <p>
        Transactions made after 8:00 p.m. Eastern Time, on weekends or on bank holidays will post on
        the next business day. Bank holidays include the Monday following each Omnivore product
        launch.
      </p>
      <p>&copy;2006 Omnivore Bank, N.A. All rights reserved.</p>
    </footer>
  )
}
