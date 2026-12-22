import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const QUERIES = ["cheap flights", "my horoscope", "free smileys", "is rex a good boy"] as const

function Rex() {
  return (
    <svg className={styles.rex} viewBox="0 0 120 100" aria-hidden>
      <path d="M22 18 Q8 22 10 52 Q14 62 24 56 Q30 36 34 24 Z" fill="#5e3b0f" />
      <path d="M98 18 Q112 22 110 52 Q106 62 96 56 Q90 36 86 24 Z" fill="#5e3b0f" />
      <ellipse cx="60" cy="46" rx="36" ry="32" fill="#c9893a" />
      <ellipse cx="60" cy="64" rx="22" ry="16" fill="#f0d2a0" />
      <ellipse cx="46" cy="40" rx="9" ry="10" fill="#fff" />
      <ellipse cx="74" cy="40" rx="9" ry="10" fill="#fff" />
      <circle cx="48" cy="42" r="5" fill="#1b1006" />
      <circle cx="72" cy="42" r="5" fill="#1b1006" />
      <circle cx="49.5" cy="40" r="1.6" fill="#fff" />
      <circle cx="73.5" cy="40" r="1.6" fill="#fff" />
      <path d="M38 28 Q46 24 54 29" stroke="#5e3b0f" strokeWidth="3" fill="none" />
      <path d="M66 29 Q74 24 82 28" stroke="#5e3b0f" strokeWidth="3" fill="none" />
      <ellipse cx="60" cy="56" rx="7" ry="5" fill="#2a1505" />
      <path d="M60 61 V66" stroke="#2a1505" strokeWidth="2" />
      <path d="M52 68 Q60 76 68 68 L66 80 Q60 86 54 80 Z" fill="#e8546a" />
    </svg>
  )
}

function Ball() {
  return (
    <svg className={styles.ballArt} viewBox="0 0 20 20" aria-hidden>
      <circle cx="10" cy="10" r="9" fill="#f2c230" stroke="#b08a10" strokeWidth="1.2" />
      <path d="M2 7 Q10 12 18 7" stroke="#fff" strokeWidth="1.6" fill="none" />
    </svg>
  )
}

/** A fake toolbar row, the kind that stacked five deep in every relative's browser. */
function Toolbar({ text }: { text: string }) {
  return (
    <span className={styles.toolbar}>
      <span className={styles.grip} />
      <span className={styles.tbLogo}>
        Fetch<b>!</b>
      </span>
      <span className={styles.box}>
        {text}
        <span className={styles.caret} />
      </span>
      <span className={styles.go}>Fetch!</span>
      <span className={styles.tbExtra}>Bones (3)</span>
      <span className={styles.tbExtra}>Sniff Page</span>
    </span>
  )
}

/** Fetch! wants a permanent home in your browser, and Rex has already moved in. */
function FetchToolbar({ format, click }: AdProps) {
  const reduce = useReducedMotion()
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setTick((n) => n + 1), 140)
    return () => clearInterval(t)
  }, [reduce])
  // Types one query a letter at a time, holds it, then the next.
  const hold = 12
  let left = tick
  let q = 0
  for (;;) {
    const len = (QUERIES[q % QUERIES.length] ?? "").length + hold
    if (left < len) break
    left -= len
    q++
  }
  const query = QUERIES[q % QUERIES.length] ?? ""
  const text = reduce ? query : query.slice(0, left)
  const fetched = !reduce && left >= query.length + 2
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <Toolbar text={text} />
      <span className={styles.stage}>
        <motion.span
          className={styles.dog}
          animate={reduce ? {} : { rotate: [-4, 4, -4], y: fetched ? [0, -6, 0] : 0 }}
          transition={{ duration: 0.6, repeat: Infinity, ease: "easeInOut" }}
        >
          <Rex />
        </motion.span>
        <motion.span
          className={styles.ball}
          initial={false}
          animate={
            fetched ? { x: "0%", y: "0%", opacity: 1 } : { x: "260%", y: "-120%", opacity: 0 }
          }
          transition={reduce ? { duration: 0 } : { duration: 0.35, ease: [0.19, 1, 0.22, 1] }}
        >
          <Ball />
        </motion.span>
      </span>
      <span className={styles.copy}>
        <span className={styles.headline}>
          Fetch<b>!</b> Toolbar
        </span>
        <span className={styles.tag}>Search from anywhere! Rex lives right in your browser!</span>
        <span className={styles.perks}>
          <span>Sniffs out results from ANY page</span>
          <span>Buries your bookmarks somewhere safe</span>
          <span>Wags when you get mail</span>
        </span>
        <span className={styles.speech}>Uninstall? Rex doesn&apos;t know that trick!</span>
      </span>
      <span className={styles.cta}>Download FREE!</span>
    </button>
  )
}

export default defineAd({
  id: "fetch-toolbar",
  advertiser: "Fetch! Search",
  href: "http://search.fetch.com/",
  formats: ["banner", "skyscraper", "popup"],
  Ad: FetchToolbar,
})
