import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

type TextAd = { readonly title: string; readonly body: string; readonly url: string }

// The keyword matcher read "free money" and did its best.
const LINKS: readonly TextAd[] = [
  {
    title: "Free Money",
    body: "Find great deals on Free Money. Compare prices and save!",
    url: "www.bargainbarn.com",
  },
  {
    title: "Get Paid To Play Games",
    body: "Members earn 1000s of Bux a day. Brenda did. Join free!",
    url: "www.buxbonanza.biz",
  },
  {
    title: "Is Your Computer Slow?",
    body: "Download more RAM in minutes. Award winning since 1998.",
    url: "www.downloadmoreram.biz",
  },
  {
    title: "Money - Free Shipping",
    body: "Buy Money at low, low prices. Order by 5pm, ships today.",
    url: "www.shopsprocket.com",
  },
  {
    title: "Free Money Wholesale",
    body: "Bulk free money for resellers. Minimum order 500 lbs.",
    url: "www.freemoneydepot.net",
  },
  {
    title: "Free Money Ringtones",
    body: "Hear the sound of free money on your cell phone. Text MONEY.",
    url: "www.tonezone.mobi",
  },
  {
    title: "Money Free - eHarvest",
    body: "Looking for Money Free? Bid on Money Free now. 0 bids.",
    url: "www.eharvest.com",
  },
  {
    title: "The Password To The Internet",
    body: "Official retailer. Accept no substitutes. Bots welcome.",
    url: "www.b0tfarm.tk",
  },
]

const SHOWN = { skyscraper: 5, box: 3 } as const

/** An Omnivore text-ad unit, contextually targeted with total confidence. */
function SponsoredLinks({ format, click }: AdProps) {
  const reduce = useReducedMotion()
  const count = format === "box" ? SHOWN.box : SHOWN.skyscraper
  const [page, setPage] = useState(0)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setPage((p) => p + 1), 7000)
    return () => clearInterval(t)
  }, [reduce])
  const start = (page * count) % LINKS.length
  const shown = [...LINKS, ...LINKS].slice(start, start + count)
  return (
    <div className={styles.ad} data-format={format}>
      <ul className={styles.list}>
        <AnimatePresence mode="popLayout" initial={false}>
          {shown.map((ad, i) => (
            <motion.li
              key={`${page}-${ad.url}`}
              className={styles.item}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.3, delay: reduce ? 0 : i * 0.08, ease: [0.19, 1, 0.22, 1] }}
            >
              <button type="button" className={styles.link} onClick={click}>
                <span className={styles.title}>{ad.title}</span>
                <span className={styles.body}>{ad.body}</span>
                <span className={styles.url}>{ad.url}</span>
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <button type="button" className={styles.byline} onClick={click}>
        Ads by Omnivore
      </button>
    </div>
  )
}

export default defineAd({
  id: "omnivore-sponsored-links",
  advertiser: "Omnivore Sponsored Links",
  href: "http://search.fetch.com/?q=free+money",
  formats: ["skyscraper", "box"],
  Ad: SponsoredLinks,
})
