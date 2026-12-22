import { useState, type FormEvent } from "react"
import { SimLink } from "../../browser/nav.tsx"
import { cashoutValue, ECONOMY } from "../../economy.ts"
import { bux, formatBux, formatCents, type Cents } from "../../lib/money.ts"
import { OmnivoreConsent } from "../omnivore/OmnivoreConsent.tsx"
import { errorText, useSiteMutation } from "../kit.ts"
import { JoinBox } from "./BuxFrame.tsx"
import { HOST, useLinkBank, useMembership } from "./useMember.ts"
import styles from "./Bux.module.css"

export function CashoutPage() {
  const member = useMembership()
  const link = useLinkBank()
  const [consent, setConsent] = useState(false)
  const [amount, setAmount] = useState("")
  const [paid, setPaid] = useState<Cents | null>(null)
  const cashout = useSiteMutation(HOST, "cashout", (n: number) => ({
    type: "cashOut",
    amount: bux(n),
  }))

  if (member.data === undefined) return <p className={styles.loading}>Counting your Bux...</p>
  if (member.data === null) return <JoinBox headline="Join to start earning REAL CASH!!!" />
  const m = member.data

  const requested = amount === "" ? m.balance : Math.max(0, Math.floor(Number(amount) || 0))
  const preview = cashoutValue(bux(Math.min(requested, m.balance)))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setPaid(null)
    cashout.mutate(requested, {
      onSuccess: (value) => {
        setPaid(value)
        setAmount("")
      },
    })
  }

  return (
    <section className={styles.cashout}>
      <h1 className={styles.sectionTitle}>Cash Out</h1>
      <div className={styles.balanceBig}>
        <span>Your balance</span>
        <b>{formatBux(m.balance)}</b>
        <span className={styles.small}>
          {ECONOMY.buxPerDollar} Bux = $1.00 | minimum cashout {formatBux(ECONOMY.minCashout)}
        </span>
      </div>

      {!m.bankLinked ? (
        <div className={styles.linkBox}>
          <h2>Step 1: Link your bank account</h2>
          <p>
            We send your money straight to your Omnivore Bank checking account. Linking takes one
            click with your Omnivore Account.
          </p>
          <button
            type="button"
            className={styles.bigButton}
            onClick={() => setConsent(true)}
            disabled={link.isPending}
          >
            {link.isPending ? "Linking..." : "Link Omnivore Bank"}
          </button>
          {link.error ? <p className={styles.error}>{errorText(link.error)}</p> : null}
          <OmnivoreConsent
            open={consent}
            onOpenChange={setConsent}
            siteName="BuxBonanza.biz"
            permissions={[
              "Your Omnivore Bank account number",
              "Permission to deposit money into your account (deposits only, pinky promise)",
            ]}
            onAllow={() => link.mutate()}
          />
        </div>
      ) : (
        <form className={styles.cashoutForm} onSubmit={submit}>
          <p className={styles.linked}>Linked to Omnivore Bank Everyday Checking</p>
          <label className={styles.amountLabel}>
            Bux to cash out
            <input
              className={styles.amountInput}
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder={String(m.balance)}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          <p>
            You will receive <b className={styles.money}>{formatCents(preview)}</b> after our tiny{" "}
            {ECONOMY.cashoutFeePercent}% processing fee.
          </p>
          <button
            type="submit"
            className={styles.moneyButton}
            disabled={cashout.isPending || m.balance < ECONOMY.minCashout}
          >
            {cashout.isPending ? "Processing..." : "CASH OUT NOW"}
          </button>
          {m.balance < ECONOMY.minCashout ? (
            <p className={styles.small}>
              You need {formatBux(bux(ECONOMY.minCashout - m.balance))} more to cash out. Go play!
            </p>
          ) : null}
          {cashout.error ? <p className={styles.error}>{errorText(cashout.error)}</p> : null}
          {paid !== null ? (
            <p className={styles.resultPaid}>
              <output>
                CHA-CHING!!! {formatCents(paid)} is on its way to your{" "}
                <SimLink href="https://bank.omnivore.com/">Omnivore Bank account</SimLink>. Check
                your OmniMail for the receipt.
              </output>
            </p>
          ) : null}
        </form>
      )}
      <p className={styles.small}>
        Total cashed out so far: {formatCents(m.cashedOut)} in {m.cashouts} payout
        {m.cashouts === 1 ? "" : "s"}.
      </p>
    </section>
  )
}
