import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

/** The classic 2003 "punch the monkey and win" banner, as a real (rigged) mini-game. */
function PunchTheChimp({ format, click }: AdProps) {
  const reduce = useReducedMotion()
  const [hits, setHits] = useState(0)
  const [x, setX] = useState(55)
  useEffect(() => {
    const t = setInterval(() => setX(15 + Math.random() * 65), 650)
    return () => clearInterval(t)
  }, [])
  const punch = () => {
    // Third punch "wins": straight to the prize claim page, like every ad of its kind.
    // Then the counter starts over, so the next prize takes three more punches.
    if (hits >= 2) {
      setHits(0)
      click()
    } else setHits((h) => h + 1)
  }
  const tall = format !== "banner" && format !== "leaderboard"
  return (
    <div className={styles.ad} data-format={format}>
      <p className={styles.headline}>PUNCH THE CHIMP!</p>
      <p className={styles.sub}>Hit him 3 times and WIN $500!!*</p>
      <span className={styles.counter}>HITS: {hits}/3</span>
      <motion.button
        type="button"
        className={styles.chimp}
        aria-label="Punch the chimp"
        animate={tall ? { left: `${x * 0.6}%`, top: `${30 + (x % 40)}%` } : { left: `${x}%` }}
        transition={reduce ? { duration: 0 } : { duration: 0.35, ease: [0.19, 1, 0.22, 1] }}
        whileTap={reduce ? {} : { rotate: -18, scale: 0.92 }}
        onPointerDown={punch}
      >
        <svg viewBox="0 0 40 48" aria-hidden>
          <circle cx="7" cy="18" r="6" fill="#8a5a2b" stroke="#000" strokeWidth="1.5" />
          <circle cx="33" cy="18" r="6" fill="#8a5a2b" stroke="#000" strokeWidth="1.5" />
          <ellipse cx="20" cy="20" rx="13" ry="14" fill="#8a5a2b" stroke="#000" strokeWidth="1.5" />
          <ellipse cx="20" cy="25" rx="9" ry="8" fill="#e8c39a" />
          <circle cx="15" cy="17" r="2.5" fill="#000" />
          <circle cx="25" cy="17" r="2.5" fill="#000" />
          <path d="M14 28 Q20 33 26 28" stroke="#000" strokeWidth="1.5" fill="none" />
          <rect
            x="12"
            y="34"
            width="16"
            height="13"
            rx="4"
            fill="#d00000"
            stroke="#000"
            strokeWidth="1.5"
          />
        </svg>
      </motion.button>
    </div>
  )
}

export default defineAd({
  id: "punch-the-chimp",
  advertiser: "PrizeSmack Promotions",
  href: "http://prizesmack.net/claim.php?won=500",
  formats: ["banner", "leaderboard", "box", "popup"],
  weight: 2,
  Ad: PunchTheChimp,
})
