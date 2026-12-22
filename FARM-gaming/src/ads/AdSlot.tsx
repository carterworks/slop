import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { useApp, useDispatch, useWorld } from "../app/context.tsx"
import { useTab } from "../browser/nav.tsx"
import { usePageLoaded } from "../browser/TabView.tsx"
import { AD_SIZES, type AdFormat } from "./contract.ts"
import { pickAd } from "./registry.ts"
import styles from "./AdSlot.module.css"

/**
 * An ad slot. Picks a creative for its format (random per mount, or fixed by
 * `seed`), sizes it like a real IAB unit and scales it down to fit narrow
 * screens. Like a 2006 ad server, it fills in a beat after the page itself
 * has loaded. Disappears once the player turns ads off as admin of the Internet.
 */
export function AdSlot(props: { format: AdFormat; seed?: number; className?: string }) {
  const noAds = useWorld((w) => w.profile?.admin.noAds ?? false)
  const { latencyScale } = useApp()
  const reduce = useReducedMotion()
  const pageLoaded = usePageLoaded()
  const [roll] = useState(() =>
    props.seed === undefined ? Math.random() : (((props.seed % 997) + 997) % 997) / 997,
  )
  const [delay] = useState(() => (300 + Math.random() * 1400) * latencyScale)
  const [served, setServed] = useState(delay <= 0)
  const tab = useTab()
  const dispatch = useDispatch()

  useEffect(() => {
    if (served || !pageLoaded) return
    const t = setTimeout(() => setServed(true), delay)
    return () => clearTimeout(t)
  }, [served, pageLoaded, delay])

  const ad = pickAd(props.format, roll)
  if (noAds || !ad) return null
  const { width, height } = AD_SIZES[props.format]
  const click = () => dispatch({ type: "browser", command: { type: "openTab", url: ad.href } })
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- hover only mirrors the ad URL into the status bar, like a real browser; it is not an action
    <aside
      className={`${styles.slot} ${props.className ?? ""}`}
      aria-label={`Advertisement: ${ad.advertiser}`}
      data-format={props.format}
      data-ad={ad.id}
      onMouseEnter={() => tab.setStatus(served ? ad.href : "Waiting for ads.klikbanner.net...")}
      onMouseLeave={() => tab.setStatus(null)}
    >
      <span className={styles.caption}>Advertisement</span>
      <div
        className={styles.frame}
        style={{ aspectRatio: `${width} / ${height}`, maxWidth: width }}
      >
        {served ? (
          // Interlaced-GIF style: the creative arrives top to bottom in chunky steps.
          <motion.div
            className={styles.creative}
            initial={reduce || delay <= 0 ? false : { clipPath: "inset(0 0 100% 0)" }}
            animate={{ clipPath: "inset(0 0 0% 0)" }}
            transition={{ duration: 0.45, ease: (t: number) => Math.ceil(t * 5) / 5 }}
          >
            <ad.Ad format={props.format} click={click} />
          </motion.div>
        ) : (
          <div className={styles.pending} aria-hidden />
        )}
      </div>
    </aside>
  )
}
