import "@fontsource/comic-neue/700.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const MEGS = [32, 64, 128, 256, 512] as const

function Chip() {
  return (
    <svg className={styles.chip} viewBox="0 0 60 20" aria-hidden>
      <rect x="1" y="1" width="58" height="14" fill="#1a7a1a" stroke="#0b3d0b" />
      {[5, 17, 29, 41].map((x) => (
        <rect key={x} x={x} y="3.5" width="9" height="8" fill="#111" />
      ))}
      <rect x="2" y="15" width="56" height="4" fill="#d4a017" />
      <rect x="27" y="15" width="3" height="5" fill="#c0c0c0" />
    </svg>
  )
}

/** Webmaster Gary bought this banner himself in 1999 and has never changed it. */
function GaryRam({ format, click }: AdProps) {
  const reduce = useReducedMotion()
  const [step, setStep] = useState(0)
  useEffect(() => {
    if (reduce) return
    // One extra tick at the end holds the bar full before it starts over.
    const t = setInterval(() => setStep((s) => (s + 1) % (MEGS.length + 1)), 700)
    return () => clearInterval(t)
  }, [reduce])
  const i = reduce ? MEGS.length - 1 : Math.min(step, MEGS.length - 1)
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.copy}>
        <span className={styles.headline}>
          Is your computer <span className={styles.slow}>SLOW?</span>{" "}
          <motion.span
            className={styles.new}
            animate={reduce ? {} : { opacity: [1, 1, 0, 0] }}
            transition={{ duration: 1, repeat: Infinity, times: [0, 0.5, 0.5, 1] }}
          >
            NEW!
          </motion.span>
        </span>
        <span className={styles.sub}>
          Download More RAM from my own server! <i>- Webmaster Gary</i>
        </span>
      </span>
      <span className={styles.meter}>
        <Chip />
        <span className={styles.bar}>
          <motion.span
            className={styles.fill}
            initial={false}
            animate={{ width: `${((i + 1) / MEGS.length) * 100}%` }}
            transition={reduce ? { duration: 0 } : { duration: 0.5, ease: "linear" }}
          />
        </span>
        <span className={styles.megs}>Your RAM: {MEGS[i]} MB</span>
      </span>
      <motion.span
        className={styles.badge}
        animate={reduce ? {} : { rotate: [-6, 6, -6] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
      >
        Award
        <br />
        Winning!
      </motion.span>
      <span className={styles.quote}>
        &quot;My PC is TWICE as fast now. Thank you Gary!&quot; - Dale, Ohio
      </span>
      <span className={styles.cta}>Click Here!</span>
      <span className={styles.foot}>Netscape Navigator 4 compatible. Est. 1998</span>
    </button>
  )
}

export default defineAd({
  id: "gary-ram-doubler",
  advertiser: "DownloadMoreRAM.biz (Webmaster Gary)",
  href: "http://downloadmoreram.biz/",
  formats: ["banner", "leaderboard", "box"],
  Ad: GaryRam,
})
