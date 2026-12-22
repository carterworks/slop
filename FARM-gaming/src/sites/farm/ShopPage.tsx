import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { useEffect, useState } from "react"
import { Link } from "react-router"
import { useChrome } from "../../browser/chrome.tsx"
import { SimLink } from "../../browser/nav.tsx"
import { useDispatch } from "../../app/context.tsx"
import { quote, UPGRADE_IDS, UPGRADES, type Upgrade, type UpgradeId } from "../../farm/catalog.ts"
import { formatCents } from "../../lib/money.ts"
import { OmnivoreConsent } from "../omnivore/OmnivoreConsent.tsx"
import { errorText, useSession } from "../kit.ts"
import { useBuy, useOwned } from "./useFarm.ts"
import styles from "./Farm.module.css"

const SECTIONS: readonly { id: Upgrade["section"]; title: string }[] = [
  { id: "core", title: "the extension" },
  { id: "mods", title: "mods" },
]

export function ShopPage() {
  const session = useSession()
  const owned = useOwned()
  const buy = useBuy()
  const [paying, setPaying] = useState<UpgradeId | null>(null)
  const [bought, setBought] = useState<string | null>(null)

  if (!session) {
    return (
      <>
        <h1 className={styles.title}>shop</h1>
        <p>
          u need an omnivore account to pay. we take OmniPay only (no checks, no money orders, no
          goats).{" "}
          <SimLink href="http://omnivore.com/login?continue=http%3A%2F%2Fb0tfarm.tk%2Fshop">
            sign in
          </SimLink>
        </p>
      </>
    )
  }
  if (!owned.data) return <p className={styles.blink}>loading the goods...</p>

  const { upgrades, installed, balance } = owned.data
  const hasFarm = upgrades.farmhand > 0
  const target = paying ? UPGRADES[paying] : null
  const targetQuote = paying ? quote(paying, upgrades) : null

  return (
    <>
      <h1 className={styles.title}>shop</h1>
      <p>
        ur OmniPay balance:{" "}
        <b className={styles.money}>{balance === null ? "?" : formatCents(balance)}</b> | all sales
        final | prices in USD
      </p>
      {hasFarm && !installed ? <InstallBox /> : null}
      {hasFarm && installed ? (
        <p className={styles.ok}>
          FARMhand is installed. click the tractor button in ur toolbar to open it.
        </p>
      ) : null}
      {bought ? (
        <p className={styles.ok}>
          <output>payment accepted: {bought}. receipt sent to ur omnimail</output>
        </p>
      ) : null}
      {buy.error ? <p className={styles.error}>{errorText(buy.error)}</p> : null}

      {SECTIONS.map((section) => (
        <section key={section.id}>
          <h2 className={styles.subtitle}>{section.title}</h2>
          <table className={styles.shop}>
            <thead className="visually-hidden">
              <tr>
                <th scope="col">Upgrade</th>
                <th scope="col">Price</th>
              </tr>
            </thead>
            <tbody>
              {UPGRADE_IDS.filter((id) => UPGRADES[id].section === section.id).map((id) => {
                const u = UPGRADES[id]
                const q = quote(id, upgrades)
                const level = upgrades[id]
                return (
                  <tr key={id}>
                    <th scope="row" className={styles.item}>
                      <b>{u.name}</b>
                      {u.prices.length > 1 ? (
                        <span className={styles.level}>
                          {" "}
                          lvl {level}/{u.prices.length}
                        </span>
                      ) : null}
                      <br />
                      <span className={styles.pitch}>{u.pitch}</span>
                    </th>
                    <td className={styles.buyCell}>
                      {q.kind === "available" ? (
                        <button
                          type="button"
                          className={styles.button}
                          disabled={buy.isPending}
                          onClick={() => {
                            setBought(null)
                            buy.reset()
                            setPaying(id)
                          }}
                        >
                          {formatCents(q.price)}
                        </button>
                      ) : q.kind === "maxed" ? (
                        <span className={styles.ownedTag}>OWNED</span>
                      ) : (
                        <span className={styles.lockedTag}>need FARMhand</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      ))}
      <p className={styles.small}>
        not sure what to buy? read the <Link to="/forum">forum</Link>. or dont. its ur money
      </p>

      <OmnivoreConsent
        open={paying !== null}
        onOpenChange={(open: boolean) => {
          if (!open) setPaying(null)
        }}
        siteName="b0tfarm.tk (B0TFARM DIGITAL GOODS, TOKELAU)"
        permissions={
          target && targetQuote?.kind === "available"
            ? [
                `Charge ${formatCents(targetQuote.price)} to your Omnivore Bank debit card for "${target.name}"`,
              ]
            : []
        }
        onAllow={() => {
          const id = paying
          if (!id) return
          buy.mutate(id, { onSuccess: () => setBought(UPGRADES[id].name) })
        }}
      />
    </>
  )
}

/** Firefox 2's install dance: the yellow info bar, then a dialog with a countdown. */
function InstallBox() {
  const chrome = useChrome()
  const dispatch = useDispatch()
  const [dialog, setDialog] = useState(false)
  const [count, setCount] = useState(3)

  useEffect(() => {
    if (!dialog || count <= 0) return
    const t = setTimeout(() => setCount((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [dialog, count])

  const requestInstall = () =>
    chrome.showInfoBar({
      id: "farm-install",
      message:
        "Wayfarer prevented this site (b0tfarm.tk) from asking you to install software on your computer.",
      actions: [
        {
          label: "Allow",
          run: () => {
            chrome.dismissInfoBar("farm-install")
            setCount(3)
            setDialog(true)
          },
        },
      ],
    })

  return (
    <div className={styles.download}>
      <p>
        <b>thx for ur purchase!!</b> now download and install FARMhand:
      </p>
      <button type="button" className={styles.bigButton} onClick={requestInstall}>
        DOWNLOAD FARMhand_v0.9b.xpi (48 KB)
      </button>
      <AlertDialog open={dialog} onOpenChange={setDialog}>
        <AlertDialogBackdrop className={styles.installBackdrop} />
        <AlertDialogContent className={styles.installDialog}>
          <div className={styles.installTitleBar}>Software Installation</div>
          <div className={styles.installBody}>
            <AlertDialogTitle className={styles.installHeading}>
              Install add-ons only from authors whom you trust.
            </AlertDialogTitle>
            <AlertDialogDescription className={styles.installText}>
              Malicious software can damage your computer or violate your privacy. You have asked to
              install the following item:
            </AlertDialogDescription>
            <div className={styles.installItem}>
              <b>FARMhand</b> (Author not verified)
              <br />
              http://b0tfarm.tk/dl/FARMhand_v0.9b.xpi
            </div>
            <div className={styles.installActions}>
              <AlertDialogClose
                className={styles.installButton}
                value="confirm"
                disabled={count > 0}
                onClick={() => {
                  dispatch({ type: "installFarm" })
                  dispatch({ type: "browser", command: { type: "setPanel", panel: "farmhand" } })
                }}
              >
                {count > 0 ? `Install Now (${count})` : "Install Now"}
              </AlertDialogClose>
              <AlertDialogClose className={styles.installButton}>Cancel</AlertDialogClose>
            </div>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
