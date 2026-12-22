import { useState } from "react"
import { SimLink } from "../../browser/nav.tsx"
import { quote, UPGRADES } from "../../farm/catalog.ts"
import { formatCents } from "../../lib/money.ts"
import { OmnivoreConsent } from "../omnivore/OmnivoreConsent.tsx"
import { errorText, useSession } from "../kit.ts"
import { useBuy, useOwned } from "./useFarm.ts"
import styles from "./Farm.module.css"

export function VipPage() {
  const session = useSession()
  const owned = useOwned()
  const buy = useBuy()
  const [paying, setPaying] = useState(false)
  const invited = session?.story.flags.vipInvited !== undefined

  if (!session || !invited) {
    return (
      <>
        <h1 className={styles.title}>403</h1>
        <p>VIP members only. u are not a VIP. u are a regular IP</p>
      </>
    )
  }
  if (!owned.data) return <p className={styles.blink}>decrypting...</p>
  const item = UPGRADES.hunter2
  const q = quote("hunter2", owned.data.upgrades)

  return (
    <section className={styles.vip}>
      <h1 className={styles.vipTitle}>VIP LOUNGE</h1>
      <p>ok so. heres the thing. i found it on a floppy disk in a dumpster behind a data center.</p>
      <p className="visually-hidden">Password: redacted. Access: everything. Copies: 1.</p>
      <pre className={styles.password} aria-hidden="true">
        {"PASSWORD: ******************\nACCESS:   EVERYTHING\nCOPIES:   1"}
      </pre>
      <h2 className={styles.subtitle}>{item.name}</h2>
      <p>{item.pitch}</p>
      {q.kind === "available" ? (
        <>
          <p>
            price: <b className={styles.money}>{formatCents(q.price)}</b> | ur balance:{" "}
            {owned.data.balance === null ? "?" : formatCents(owned.data.balance)}
          </p>
          <button
            type="button"
            className={styles.bigButton}
            onClick={() => setPaying(true)}
            disabled={buy.isPending}
          >
            {buy.isPending ? "transferring..." : "BUY THE INTERNET"}
          </button>
          {buy.error ? <p className={styles.error}>{errorText(buy.error)}</p> : null}
          <OmnivoreConsent
            open={paying}
            onOpenChange={setPaying}
            siteName="b0tfarm.tk (B0TFARM DIGITAL GOODS, TOKELAU)"
            permissions={[
              `Charge ${formatCents(q.price)} to your Omnivore Bank debit card for "${item.name}"`,
            ]}
            onAllow={() => buy.mutate("hunter2")}
          />
        </>
      ) : (
        <p className={styles.ok}>
          its yours. check ur inbox, then go to{" "}
          <SimLink href="https://the.internet/">the.internet</SimLink>
        </p>
      )}
    </section>
  )
}
