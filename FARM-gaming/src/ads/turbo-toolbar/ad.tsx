import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const TICK_MS = 900

function Rocket() {
  return (
    <svg className={styles.rocket} viewBox="0 0 32 32" aria-hidden>
      <path d="M8 24 L3 29 L5 22 Z" fill="#ff8a00" />
      <path d="M8 24 L11 27 L4 30 Z" fill="#ffd200" />
      <path
        d="M9 23 C9 14 17 5 29 3 C27 15 18 23 9 23 Z"
        fill="#e8e8e8"
        stroke="#333"
        strokeWidth="1.2"
      />
      <circle cx="21" cy="11" r="3" fill="#3aa0ff" stroke="#333" strokeWidth="1" />
      <path d="M9 17 L5 18 L9 13 Z" fill="#d00000" stroke="#333" strokeWidth="0.8" />
      <path d="M15 23 L14 27 L19 23 Z" fill="#d00000" stroke="#333" strokeWidth="0.8" />
    </svg>
  )
}

function Gauge({ value, still }: { value: number; still: boolean }) {
  const angle = -90 + (value / 100) * 180
  return (
    <svg className={styles.gauge} viewBox="0 0 60 36" aria-hidden>
      <path d="M6 32 A24 24 0 0 1 54 32" fill="none" stroke="#333" strokeWidth="7" />
      <path d="M6 32 A24 24 0 0 1 22 9.4" fill="none" stroke="#d00000" strokeWidth="5" />
      <path d="M22 9.4 A24 24 0 0 1 38 9.4" fill="none" stroke="#ffd200" strokeWidth="5" />
      <path d="M38 9.4 A24 24 0 0 1 54 32" fill="none" stroke="#2fb12f" strokeWidth="5" />
      <motion.path
        d="M28.6 32 L30 10 L31.4 32 Z"
        fill="#000"
        style={{ originX: 0.5, originY: 1 }}
        initial={{ rotate: -90 }}
        animate={{ rotate: angle }}
        transition={still ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 9 }}
      />
      <circle cx="30" cy="32" r="3" fill="#000" />
    </svg>
  )
}

function Btn({ children, glyph }: { children: string; glyph: string }) {
  return (
    <span className={styles.tbtn}>
      <span className={styles.glyph} style={{ background: glyph }} aria-hidden />
      {children}
    </span>
  )
}

/**
 * ZoomBar: a "free" toolbar that speeds up your PC by being installed. The ad is a fake
 * toolbar, then a fake speedometer that gets faster the longer you look at it.
 */
function TurboToolbar({ format, click }: AdProps) {
  const still = useReducedMotion() ?? false
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (still) return
    const t = setInterval(() => setTick((n) => n + 1), TICK_MS)
    return () => clearInterval(t)
  }, [still])
  const before = 14
  const after = still ? 96 : 60 + ((tick * 13) % 40)
  const speedup = still ? 600 : 300 + ((tick * 37) % 400)
  const big = format === "preroll"
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.toolbar}>
        <span className={styles.grip} aria-hidden />
        <span className={styles.logo}>
          <Rocket />
          Zoom<b>Bar</b>
        </span>
        <span className={styles.search}>
          <span className={styles.field}>Search the Web...</span>
          <span className={styles.go}>Search</span>
        </span>
        <Btn glyph="linear-gradient(#ffe36a, #f0a800)">Smileys</Btn>
        <Btn glyph="linear-gradient(#ff8080, #c00000)">Pop-up Blocker</Btn>
        {big ? <Btn glyph="linear-gradient(#8fd0ff, #0060c0)">Weather</Btn> : null}
        {big ? <Btn glyph="linear-gradient(#b4ff6a, #2a9a00)">Horoscope</Btn> : null}
      </span>

      <span className={styles.body}>
        <span className={styles.pitch}>
          <span className={styles.headline}>
            Is your PC running <i>SLOW</i>?
          </span>
          <span className={styles.sub}>
            Install the FREE ZoomBar and surf up to <b>{speedup}% FASTER!!</b>
          </span>
          {big ? (
            <span className={styles.list}>
              <span>Fixes slow Internet</span>
              <span>Removes "lag" from your modem</span>
              <span>Makes the hourglass go away</span>
              <span>Adds 4 helpful search boxes</span>
            </span>
          ) : null}
        </span>
        <span className={styles.meters}>
          <span className={styles.meter}>
            <Gauge value={before} still />
            <span className={styles.label}>Before</span>
          </span>
          <span className={styles.meter}>
            <Gauge value={after} still={still} />
            <span className={styles.label}>After</span>
          </span>
        </span>
        <span className={styles.cta}>
          {big ? "Install ZoomBar FREE" : "Speed Up FREE"}
          {big ? <small>Also sets your home page for you</small> : null}
        </span>
      </span>
    </button>
  )
}

export default defineAd({
  id: "turbo-toolbar",
  advertiser: "ZoomBar Technologies",
  href: "http://zoombar-free.net/install.php?bundle=all&homepage=yes",
  formats: ["leaderboard", "preroll"],
  Ad: TurboToolbar,
})
