import { SimLink } from "../../browser/nav.tsx"
import styles from "./GarySite.module.css"

const TRIED = ["password", "letmein", "12345", "god", "Gary"] as const

/** Gary's other domain: the game's goal, owned by the one man who tried to guess it. */
export default function GarySite() {
  return (
    <div className={styles.page}>
      <div className={styles.sheet}>
        <h1 className={styles.title}>PasswordToTheInternet.com</h1>
        <p className={styles.construction}>
          <span className={styles.stripes} aria-hidden="true" />
          UNDER CONSTRUCTION
          <span className={styles.stripes} aria-hidden="true" />
        </p>
        <p>Welcome to PasswordToTheInternet.com. This site is not finished.</p>
        <p>
          I registered it in 1999 because I figured somebody would, and I got there first. When I
          find the password I will put it right here on this page for free.
        </p>
        <h2 className={styles.subtitle}>Passwords I have tried so far</h2>
        <ul className={styles.tried}>
          {TRIED.map((p) => (
            <li key={p}>
              <s>{p}</s>
            </li>
          ))}
        </ul>
        <p>If you know the real one please do not email me, my son reads my email.</p>
        <p className={styles.counter}>
          Hit counter: <span className={styles.digits}>000014</span>. Eleven of those are me.
        </p>
        <hr className={styles.rule} />
        <p className={styles.small}>
          Also visit my other site,{" "}
          <SimLink href="http://downloadmoreram.biz/">DownloadMoreRAM.biz</SimLink>. Best viewed in
          Netscape Navigator 4 at 800x600.
        </p>
      </div>
    </div>
  )
}
