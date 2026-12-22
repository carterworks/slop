import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useId, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const OFFERS = [
  "Try a FREE credit report",
  "Join the DVD Club (6 for 1c!)",
  "Switch your cell plan",
  "Tour a beach timeshare",
  "Refer 8 friends who complete 5 offers",
]
const DONE = OFFERS.length - 1

function Player({ reduce }: { reduce: boolean }) {
  // Several copies of the ad can be on one page; gradient ids must not collide.
  const id = useId()
  const body = `${id}-body`
  const lcd = `${id}-lcd`
  return (
    <motion.svg
      className={styles.player}
      viewBox="0 0 60 100"
      aria-hidden
      animate={reduce ? {} : { rotate: [-6, 6, -6], y: ["0%", "-4%", "0%"] }}
      transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
    >
      <defs>
        <linearGradient id={body} x1="0" x2="1">
          <stop offset="0" stopColor="#ff9a1f" />
          <stop offset="0.45" stopColor="#ffc46b" />
          <stop offset="1" stopColor="#e06a00" />
        </linearGradient>
        <linearGradient id={lcd} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c9f7c0" />
          <stop offset="1" stopColor="#7fcf72" />
        </linearGradient>
      </defs>
      <rect x="4" y="2" width="52" height="96" rx="7" fill={`url(#${body})`} stroke="#6b3300" />
      <rect x="10" y="9" width="40" height="30" rx="2" fill={`url(#${lcd})`} stroke="#333" />
      <text x="30" y="20" textAnchor="middle" fontSize="6.5" fontFamily="Courier New, monospace">
        TuneBrick
      </text>
      <text x="30" y="31" textAnchor="middle" fontSize="5.5" fontFamily="Courier New, monospace">
        2GB 512 SONGS
      </text>
      <rect x="10" y="48" width="18" height="10" rx="2" fill="#444" stroke="#000" />
      <rect x="32" y="48" width="18" height="10" rx="2" fill="#444" stroke="#000" />
      <circle cx="30" cy="76" r="13" fill="#333" stroke="#000" />
      <path d="M27 71 L35 76 L27 81 Z" fill="#ffc46b" />
      <rect x="22" y="93" width="16" height="2" fill="#6b3300" />
      <path d="M8 6 Q20 2 36 4" stroke="#fff" strokeWidth="2" fill="none" opacity="0.6" />
    </motion.svg>
  )
}

function Notes({ reduce }: { reduce: boolean }) {
  if (reduce) return null
  return (
    <>
      {[0, 1, 2].map((i) => (
        <motion.svg
          key={i}
          className={styles.note}
          style={{ left: `${10 + i * 28}%` }}
          viewBox="0 0 12 16"
          aria-hidden
          initial={{ opacity: 0, y: "0%" }}
          animate={{ opacity: [0, 1, 0], y: ["40%", "-120%"] }}
          transition={{ duration: 2.2, delay: i * 0.7, repeat: Infinity, ease: "easeOut" }}
        >
          <path d="M4 2 L11 0 V11 A2.5 2 0 1 1 9 9 V3.5 L6 4.3 V13 A2.5 2 0 1 1 4 11 Z" />
        </motion.svg>
      ))}
    </>
  )
}

function TunebrickOffer({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [checked, setChecked] = useState(reduce ? DONE : 0)
  useEffect(() => {
    if (reduce) return
    // Tick through the "easy" offers, sit on the last one, then start over for the next sucker.
    const t = setInterval(() => setChecked((n) => (n >= DONE + 3 ? 0 : n + 1)), 700)
    return () => clearInterval(t)
  }, [reduce])
  const done = Math.min(checked, DONE)
  const pct = done === DONE ? 99 : Math.round((done / OFFERS.length) * 100)
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.art}>
        <Notes reduce={reduce} />
        <Player reduce={reduce} />
        <span className={styles.burst} aria-hidden>
          FREE!
        </span>
      </span>
      <span className={styles.head}>
        <span className={styles.title}>Get a FREE TuneBrick 2GB!</span>
        <span className={styles.sub}>
          Holds 512 songs! Just complete <b>5 easy offers</b>.
        </span>
      </span>
      <span className={styles.offers}>
        {OFFERS.map((o, i) => (
          <span key={o} className={styles.offer} data-done={i < done || undefined}>
            <span className={styles.box} aria-hidden>
              {i < done ? (
                <svg viewBox="0 0 10 10">
                  <path d="M1.5 5.5 L4 8 L8.5 2" stroke="#090" strokeWidth="2" fill="none" />
                </svg>
              ) : null}
            </span>
            {o}
          </span>
        ))}
      </span>
      <span className={styles.progress}>
        <span className={styles.bar}>
          <motion.span
            className={styles.fill}
            animate={{ width: `${pct}%` }}
            transition={reduce ? { duration: 0 } : { duration: 0.4, ease: [0.19, 1, 0.22, 1] }}
          />
        </span>
        <span className={styles.pct}>{pct}% complete!</span>
      </span>
      <span className={styles.cta}>Claim My TuneBrick!</span>
      <span className={styles.fine}>
        Over 4 people have already received their TuneBrick! Shipping &amp; handling $49.95.
      </span>
    </button>
  )
}

export default defineAd({
  id: "tunebrick-offer",
  advertiser: "GizmoGimme Rewards Program",
  href: "http://gizmogimme-rewards.com/tunebrick/offers.php?step=1&ref=bux",
  formats: ["skyscraper", "box", "leaderboard"],
  Ad: TunebrickOffer,
})
