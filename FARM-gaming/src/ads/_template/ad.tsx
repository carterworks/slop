import { defineAd } from "../contract.ts"
import styles from "./ad.module.css"

// TEMPLATE: copy with `pnpm new:ad <id>`. The id must equal the folder name.
export default defineAd({
  id: "_template",
  advertiser: "Example Widgets Inc.",
  href: "http://example-widgets.biz/",
  formats: ["banner", "leaderboard"],
  Ad: ({ click }) => (
    <button type="button" className={styles.ad} onClick={click}>
      CLICK HERE for FREE WIDGETS!!!
      <span className={styles.cta}>Go!</span>
    </button>
  ),
})
