import "@fontsource/anton/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const WEDGES = [
  { label: "CAR", color: "#e00000" },
  { label: "TV", color: "#0047d6" },
  { label: "$5K", color: "#009a00" },
  { label: "TRIP", color: "#ff8a00" },
  { label: "PC", color: "#8a00c8" },
  { label: "MP3", color: "#00a3c4" },
]
const R = 46
const point = (deg: number, r = R) => {
  const a = ((deg - 90) * Math.PI) / 180
  return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`
}

function Wheel({ reduce }: { reduce: boolean }) {
  return (
    <svg className={styles.wheel} viewBox="-50 -58 100 108" aria-hidden>
      <motion.g
        animate={reduce ? {} : { rotate: 360 }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "linear" }}
      >
        {WEDGES.map((w, i) => (
          <g key={w.label}>
            <path
              d={`M0 0 L${point(i * 60)} A${R} ${R} 0 0 1 ${point(i * 60 + 60)} Z`}
              fill={w.color}
              stroke="#fff"
              strokeWidth="1.2"
            />
            <text
              transform={`rotate(${i * 60 + 30}) translate(0 -30)`}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#fff"
              stroke="#000"
              strokeWidth="0.6"
              paintOrder="stroke"
              fontSize="11"
              fontWeight="900"
              fontFamily="Arial, Helvetica, sans-serif"
            >
              {w.label}
            </text>
          </g>
        ))}
        <circle r="8" fill="#ffd700" stroke="#7a5a00" strokeWidth="1.5" />
        <circle r="3" fill="#fff6b0" />
      </motion.g>
      <circle r={R + 1.5} fill="none" stroke="#000" strokeWidth="3" />
      <path d="M-8 -57 L8 -57 L0 -41 Z" fill="#ffd700" stroke="#000" strokeWidth="1.5" />
    </svg>
  )
}

// Three copies of 0-9 so every digit spins at least twice before landing.
const REEL = Array.from({ length: 30 }, (_, k) => k % 10)
const NUMBER = ["1", ",", "0", "0", "0", ",", "0", "0", "0"]
const CYCLE = 3.8

/** A slot-machine visitor counter that rolls and always lands on you. */
function Odometer({ reduce }: { reduce: boolean }) {
  return (
    <span className={styles.odometer}>
      <span className="visually-hidden">1,000,000</span>
      {NUMBER.map((ch, i) => {
        if (ch === ",")
          return (
            <span key={i} className={styles.comma} aria-hidden>
              ,
            </span>
          )
        const n = NUMBER.slice(0, i).filter((c) => c !== ",").length
        const stop = `${-(20 + Number(ch))}em`
        const spin = 1.1 + n * 0.2
        return (
          <span key={i} className={styles.digit} aria-hidden>
            <motion.span
              className={styles.reel}
              initial={{ y: stop }}
              animate={reduce ? { y: stop } : { y: ["0em", stop] }}
              transition={
                reduce
                  ? { duration: 0 }
                  : {
                      duration: spin,
                      ease: [0.19, 1, 0.22, 1],
                      repeat: Infinity,
                      repeatDelay: CYCLE - spin,
                    }
              }
            >
              {REEL.map((d, k) => (
                <span key={k}>{d}</span>
              ))}
            </motion.span>
          </span>
        )
      })}
    </span>
  )
}

const YELLOW = "#fff200"
const PINK = "#ff5ad2"

function MillionthVisitor({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [left, setLeft] = useState(59)
  useEffect(() => {
    // The deadline resets itself, as all prize deadlines do.
    const t = setInterval(() => setLeft((s) => (s <= 1 ? 59 : s - 1)), 1000)
    return () => clearInterval(t)
  }, [])
  // One full colour swap per second: loud, but well under the 3-flashes-a-second limit.
  const flash = { duration: 1, times: [0, 0.5, 0.5, 1], repeat: Infinity, ease: "linear" as const }
  return (
    <motion.button
      type="button"
      className={styles.ad}
      data-format={format}
      onClick={click}
      animate={reduce ? {} : { backgroundColor: [YELLOW, YELLOW, PINK, PINK] }}
      transition={flash}
    >
      <Wheel reduce={reduce} />
      <motion.span
        className={styles.headline}
        animate={reduce ? {} : { color: ["#e00000", "#e00000", "#0033cc", "#0033cc"] }}
        transition={flash}
      >
        CONGRATULATIONS!!!
      </motion.span>
      <span className={styles.copy}>
        <span className={styles.line}>
          You are our <Odometer reduce={reduce} />
          th visitor!
        </span>
        <span className={styles.body}>
          You have been randomly selected to receive a <b>FREE PRIZE</b>. Spin the wheel to see what
          you have WON!
        </span>
      </span>
      <span className={styles.cta}>
        CLAIM PRIZE!
        <span className={styles.timer}>Expires in 0:{String(left).padStart(2, "0")}</span>
      </span>
      <span className={styles.fine}>
        Today&apos;s other 1,000,000th visitors: 48,113. Do not close this window or your prize will
        go to the next visitor.
      </span>
    </motion.button>
  )
}

export default defineAd({
  id: "millionth-visitor",
  advertiser: "WinnerZone Sweepstakes Network",
  href: "http://winnerzone-prizes.biz/claim.asp?visitor=1000000",
  formats: ["banner", "leaderboard", "box", "popup"],
  weight: 2,
  Ad: MillionthVisitor,
})
