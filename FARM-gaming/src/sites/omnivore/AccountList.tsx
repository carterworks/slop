import type { ReactNode } from "react"
import type { AccountSummary } from "../../world/store.ts"
import styles from "./OmnivoreSite.module.css"

/** One row per account: the grape initial badge, name and address, then an action. */
export function AccountList(props: {
  accounts: readonly AccountSummary[]
  renderAction: (account: AccountSummary) => ReactNode
}) {
  return (
    <ul className={styles.accountList}>
      {props.accounts.map((a) => (
        <li key={a.username} className={styles.accountRow}>
          <span className={styles.accountBadge} aria-hidden="true">
            {a.displayName.slice(0, 1).toUpperCase()}
          </span>
          <span className={styles.accountWho}>
            <b>{a.displayName}</b>
            <span className={styles.muted}>{a.username}@omnivore.com</span>
          </span>
          {props.renderAction(a)}
        </li>
      ))}
    </ul>
  )
}
