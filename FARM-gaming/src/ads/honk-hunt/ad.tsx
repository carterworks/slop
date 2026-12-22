import "@fontsource/anton/400.css"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useRef, useState, type PointerEvent } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const TO_WIN = 3

interface Flight {
  readonly n: number
  readonly x: number
  readonly y: number
  readonly dir: 1 | -1
  readonly dur: number
}

interface Puff {
  readonly n: number
  readonly x: number
  readonly y: number
  readonly hit: boolean
}

const flight = (n: number, wide: boolean): Flight => ({
  n,
  x: 10 + Math.random() * 70,
  y: wide ? 4 + Math.random() * 14 : 18 + Math.random() * 36,
  dir: Math.random() < 0.5 ? 1 : -1,
  dur: 2 + Math.random() * 1.4,
})

const MISSES = [
  "MISS! The goose is laughing at you!",
  "HONK HONK! Too slow, partner!",
  "Missed! Lead the target!",
  "Nope! That goose has a family!",
]

function Goose({ reduce, dir }: { reduce: boolean; dir: 1 | -1 }) {
  return (
    <svg className={styles.gooseArt} viewBox="0 0 80 50" aria-hidden>
      <g transform={dir === 1 ? undefined : "translate(80 0) scale(-1 1)"}>
        <path d="M6 30 L0 26 L1 34 Z" fill="#222" />
        <ellipse
          cx="30"
          cy="31"
          rx="24"
          ry="10"
          fill="#8b7d6b"
          stroke="#2b2116"
          strokeWidth="1.2"
        />
        <ellipse cx="34" cy="36" rx="16" ry="5" fill="#e9e1d2" />
        <path d="M50 28 Q60 26 62 12" stroke="#111" strokeWidth="6" fill="none" />
        <ellipse cx="64" cy="10" rx="7" ry="5.5" fill="#111" />
        <path d="M60 12 Q63 16 67 13" stroke="#fff" strokeWidth="2.2" fill="none" />
        <path d="M70 9 L79 11 L70 13 Z" fill="#2a2a2a" />
        <circle cx="65.5" cy="8" r="1.2" fill="#fff" />
        <motion.g
          style={{ originX: 0.15, originY: 1 }}
          animate={reduce ? {} : { rotate: [-28, 32, -28] }}
          transition={{ duration: 0.45, repeat: Infinity, ease: "easeInOut" }}
        >
          <path
            d="M24 28 Q30 4 50 2 Q42 18 38 29 Z"
            fill="#6b5e4d"
            stroke="#2b2116"
            strokeWidth="1.2"
          />
        </motion.g>
      </g>
    </svg>
  )
}

function Crosshair() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden>
      <circle cx="10" cy="10" r="7" fill="none" stroke="#d00" strokeWidth="1.6" />
      <path d="M10 0 V7 M10 13 V20 M0 10 H7 M13 10 H20" stroke="#d00" strokeWidth="1.6" />
    </svg>
  )
}

function Shell({ spent }: { spent: boolean }) {
  return (
    <svg className={styles.shell} viewBox="0 0 8 20" aria-hidden data-spent={spent || undefined}>
      <rect
        x="1"
        y="6"
        width="6"
        height="13"
        rx="1"
        fill="#d40000"
        stroke="#000"
        strokeWidth="0.8"
      />
      <rect x="0.5" y="15" width="7" height="4.5" fill="#d9a400" stroke="#000" strokeWidth="0.8" />
    </svg>
  )
}

function HonkHunt({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const wide = format === "banner" || format === "leaderboard"
  const field = useRef<HTMLDivElement>(null)
  const [goose, setGoose] = useState(() => flight(0, wide))
  const [hits, setHits] = useState(0)
  const [shots, setShots] = useState(0)
  const [puff, setPuff] = useState<Puff | null>(null)
  const [msg, setMsg] = useState("Click the goose! 3 hits WINS!")

  const at = (e: PointerEvent) => {
    const r = field.current?.getBoundingClientRect()
    if (!r || r.width === 0) return { x: 50, y: 50 }
    return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }
  }

  const miss = (e: PointerEvent) => {
    setShots((s) => s + 1)
    setPuff({ n: shots, ...at(e), hit: false })
    setMsg(MISSES[shots % MISSES.length] ?? "MISS!")
  }

  const hit = (e: PointerEvent) => {
    e.stopPropagation()
    setShots((s) => s + 1)
    setPuff({ n: shots, ...at(e), hit: true })
    // The third goose "wins": straight to the prize claim page, like the real ones.
    // Then the hunt starts over, so the next prize takes three more geese.
    if (hits + 1 >= TO_WIN) {
      setHits(0)
      setMsg("WINNER!!! Claiming your TV...")
      setGoose(flight(goose.n + 1, wide))
      click()
      return
    }
    setHits(hits + 1)
    setMsg(`HONK! Nice shot! ${TO_WIN - hits - 1} more to WIN!`)
    setGoose(flight(goose.n + 1, wide))
  }

  const from = goose.dir === 1 ? "-20%" : "105%"
  const to = goose.dir === 1 ? "105%" : "-20%"
  const bob = [`${goose.y}%`, `${goose.y - 4}%`, `${goose.y + 3}%`, `${goose.y}%`]

  return (
    <div className={styles.ad} data-format={format}>
      <div className={styles.field} ref={field} onPointerDown={miss}>
        <svg className={styles.scenery} viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
          <path d="M0 14 Q15 4 30 12 T60 10 T100 12 V30 H0 Z" fill="#3f8f2f" />
          <path d="M0 20 Q20 14 45 19 T100 18 V30 H0 Z" fill="#2c6e1f" />
          {[6, 9, 13, 72, 76, 81, 94].map((x) => (
            <path
              key={x}
              d={`M${x} 30 Q${x - 1} 16 ${x + 0.6} 8`}
              stroke="#5a3d16"
              strokeWidth="0.8"
              fill="none"
            />
          ))}
        </svg>
        <motion.button
          key={goose.n}
          type="button"
          className={styles.goose}
          aria-label="Shoot the goose"
          onPointerDown={hit}
          initial={
            reduce
              ? { left: `${goose.x}%`, top: `${goose.y}%` }
              : { left: from, top: `${goose.y}%` }
          }
          animate={reduce ? { left: `${goose.x}%`, top: `${goose.y}%` } : { left: to, top: bob }}
          transition={reduce ? { duration: 0 } : { duration: goose.dur, ease: "linear" }}
          onAnimationComplete={() => {
            if (reduce) return
            setMsg("HONK! It got away! Here comes another one!")
            setGoose(flight(goose.n + 1, wide))
          }}
        >
          <Goose reduce={reduce} dir={goose.dir} />
        </motion.button>
        <AnimatePresence>
          {puff ? (
            <motion.span
              key={puff.n}
              className={styles.puff}
              data-hit={puff.hit || undefined}
              style={{ left: `${puff.x}%`, top: `${puff.y}%` }}
              initial={reduce ? { opacity: 1 } : { opacity: 1, scale: 0.4 }}
              animate={{ opacity: 0, scale: 1 }}
              transition={{ duration: reduce ? 0.01 : 0.7, ease: [0.19, 1, 0.22, 1] }}
              aria-hidden
            >
              {puff.hit ? "HONK!" : "BLAM!"}
            </motion.span>
          ) : null}
        </AnimatePresence>
      </div>
      <p className={styles.title}>
        <span className={styles.cross}>
          <Crosshair />
        </span>
        HONK HUNT!
      </p>
      <p className={styles.sub}>Bag 3 geese and WIN a 42&quot; PLASMA TV!</p>
      <div className={styles.score} aria-live="polite">
        <span>
          GEESE: {hits}/{TO_WIN}
        </span>
        <span className={styles.shells}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Shell key={i} spent={i < shots % 6} />
          ))}
        </span>
      </div>
      <p className={styles.msg}>{msg}</p>
      <button type="button" className={styles.claim} onClick={click}>
        Can&apos;t aim? Claim your TV anyway!
      </button>
      <p className={styles.fine}>
        No purchase necessary. Winner must pick up TV in person at our warehouse in Moose Jaw,
        Saskatchewan, Tuesdays 4:15-4:20am.
      </p>
    </div>
  )
}

export default defineAd({
  id: "honk-hunt",
  advertiser: "TrophyClick Sweepstakes Inc.",
  href: "http://trophyclick-sweeps.net/winner.cfm?prize=plasma42",
  formats: ["preroll", "popup", "box", "banner"],
  weight: 2,
  Ad: HonkHunt,
})
