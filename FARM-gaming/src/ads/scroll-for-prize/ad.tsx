import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useId, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const LINES = [
  "Your FREE $500 Gift Card is BELOW this line!",
  "Keep scrolling...",
  "Almost there!!",
  "A little more...",
] as const
const BOTTOM = LINES.length
// The thumb covers this much of the track, so it travels the rest.
const THUMB = 36

function GiftCard({ reduce }: { reduce: boolean }) {
  const gold = useId()
  return (
    <motion.svg
      className={styles.card}
      viewBox="0 0 64 44"
      aria-hidden
      animate={reduce ? {} : { rotate: [-8, 6, -8] }}
      transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
    >
      <defs>
        <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff3a0" />
          <stop offset="0.45" stopColor="#ffc400" />
          <stop offset="1" stopColor="#c98a00" />
        </linearGradient>
      </defs>
      <rect x="2" y="6" width="60" height="36" rx="4" fill={`url(#${gold})`} stroke="#6b4a00" />
      <rect x="40" y="6" width="7" height="36" fill="#d4001e" />
      <path d="M43.5 6 C36 -2 30 4 43.5 8 C57 4 51 -2 43.5 6 Z" fill="#d4001e" stroke="#7a0010" />
      <text x="8" y="24" fill="#7a0010" fontFamily="Anton, Impact, sans-serif" fontSize="13">
        $500
      </text>
      <text
        x="8"
        y="34"
        fill="#6b4a00"
        fontFamily="Arial, sans-serif"
        fontSize="6"
        fontWeight="700"
      >
        GIFT CARD
      </text>
    </motion.svg>
  )
}

function Arrow({ down }: { down: boolean }) {
  return (
    <svg viewBox="0 0 8 8" aria-hidden>
      <path d={down ? "M1 2.5 H7 L4 6 Z" : "M1 5.5 H7 L4 2 Z"} fill="#000" />
    </svg>
  )
}

/** A fake 2006 scrollbar beside a tiny text window. The scroll reflex does the rest. */
function ScrollForPrize({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [step, setStep] = useState(0)
  const bottom = step >= BOTTOM

  const down = () => setStep((s) => Math.min(BOTTOM, s + 1))
  const up = () => setStep((s) => Math.max(0, s - 1))
  const claim = () => {
    if (!bottom) return
    setStep(0)
    click()
  }

  return (
    <div className={styles.ad} data-format={format}>
      {format === "banner" ? null : <GiftCard reduce={reduce} />}
      <p className={styles.headline}>
        <span className={styles.big}>
          SCROLL DOWN
          <motion.svg
            className={styles.hint}
            viewBox="0 0 10 12"
            aria-hidden
            animate={reduce ? {} : { y: ["-10%", "20%", "-10%"] }}
            transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
          >
            <path
              d="M3 0 H7 V5 H10 L5 11 L0 5 H3 Z"
              fill="#ffe600"
              stroke="#000"
              strokeWidth="0.8"
            />
          </motion.svg>
        </span>
        <span className={styles.rest}>
          to claim your <b>FREE</b> Gift Card!
        </span>
      </p>
      <div className={styles.window}>
        <div className={styles.view} aria-live="polite">
          {bottom ? (
            <motion.button
              key="claim"
              type="button"
              className={styles.claim}
              onClick={claim}
              initial={reduce ? false : { y: "100%", opacity: 0 }}
              animate={{ y: "0%", opacity: 1 }}
              transition={{ duration: 0.2, ease: [0.19, 1, 0.22, 1] }}
            >
              You scrolled! Click here to claim your FREE Gift Card
            </motion.button>
          ) : (
            <motion.span
              key={step}
              className={styles.line}
              initial={reduce ? false : { y: "100%", opacity: 0 }}
              animate={{ y: "0%", opacity: 1 }}
              transition={{ duration: 0.2, ease: [0.19, 1, 0.22, 1] }}
            >
              {LINES[step]}
            </motion.span>
          )}
        </div>
        <div className={styles.scrollbar}>
          <button type="button" className={styles.arrow} aria-label="Scroll up" onClick={up}>
            <Arrow down={false} />
          </button>
          <span className={styles.track} aria-hidden>
            <motion.span
              className={styles.thumb}
              style={{ height: `${THUMB}%` }}
              initial={false}
              animate={{ top: `${(step / BOTTOM) * (100 - THUMB)}%` }}
              transition={reduce ? { duration: 0 } : { duration: 0.18, ease: [0.19, 1, 0.22, 1] }}
            />
          </span>
          <button
            type="button"
            className={`${styles.arrow} ${styles.down}`}
            aria-label="Scroll down"
            onClick={down}
          >
            <Arrow down />
          </button>
        </div>
      </div>
      {format === "box" ? (
        <p className={styles.fine}>
          Offer open to U.S. residents 18+ with a working mouse. Gift Card redeemable at
          participating ScrollRight partner stores.
        </p>
      ) : null}
    </div>
  )
}

export default defineAd({
  id: "scroll-for-prize",
  advertiser: "ScrollRight Media",
  href: "http://scrollright-media.biz/giftcard.php?scrolled=4",
  formats: ["banner", "leaderboard", "box"],
  Ad: ScrollForPrize,
})
