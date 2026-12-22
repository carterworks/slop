import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState, type ReactNode } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const INK = "#0d140d"

function Kitchen({ reduce }: { reduce: boolean }) {
  return (
    <g>
      <rect x="0" y="66" width="160" height="34" fill="#4f5d4c" />
      <rect x="96" y="14" width="40" height="56" fill="#9aa596" stroke={INK} />
      <path d="M96 34 L136 34" stroke={INK} />
      <rect x="128" y="20" width="3" height="10" fill={INK} />
      <motion.path
        d="M96 14 L80 22 L80 64 L96 70 Z"
        fill="#c9d2c5"
        stroke={INK}
        animate={reduce ? {} : { opacity: [0.85, 1, 0.85] }}
        transition={{ duration: 2.4, repeat: Infinity }}
      />
      <rect x="0" y="40" width="70" height="26" fill="#6d7a69" stroke={INK} />
      <motion.g
        animate={reduce ? {} : { x: [-40, 0, 0, 2, 0, 0], y: [0, 0, 0, -3, 0, 0] }}
        transition={{ duration: 6, repeat: Infinity, times: [0, 0.3, 0.55, 0.65, 0.75, 1] }}
      >
        <ellipse cx="66" cy="70" rx="13" ry="7" fill={INK} />
        <path d="M76 66 L84 52 L89 54 L86 64 Z" fill={INK} />
        <circle cx="85" cy="52" r="5" fill={INK} />
        <path d="M82 48 L83 42 L86 47 Z" fill={INK} />
        <path d="M89 53 L95 53" stroke="#e8eee4" strokeWidth="1.6" />
        <path d="M56 70 L50 62" stroke={INK} strokeWidth="2.5" />
        <path d="M58 75 L58 82 M74 75 L74 82" stroke={INK} strokeWidth="3" />
      </motion.g>
    </g>
  )
}

function Den({ reduce }: { reduce: boolean }) {
  return (
    <g>
      <rect x="0" y="70" width="160" height="30" fill="#4f5d4c" />
      <rect x="10" y="20" width="34" height="24" fill="#9aa596" stroke={INK} />
      <path d="M20 22 L26 36 L34 26" stroke={INK} fill="none" />
      <rect x="30" y="50" width="100" height="24" rx="4" fill="#6d7a69" stroke={INK} />
      <rect x="24" y="44" width="12" height="30" rx="4" fill="#5b6858" stroke={INK} />
      <rect x="124" y="44" width="12" height="30" rx="4" fill="#5b6858" stroke={INK} />
      <motion.g
        style={{ originX: "80px", originY: "60px" }}
        animate={reduce ? {} : { rotate: [-8, 8, -8], y: [0, -6, 0] }}
        transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
      >
        <ellipse cx="80" cy="54" rx="12" ry="9" fill={INK} />
        <circle cx="72" cy="44" r="6" fill={INK} />
        <path d="M68 40 L67 34 L71 38 Z M74 38 L77 33 L77 39 Z" fill={INK} />
        <path d="M92 54 Q100 46 96 38" stroke={INK} strokeWidth="2.5" fill="none" />
      </motion.g>
      <path d="M100 30 L112 26 L110 34 Z" fill="#c9d2c5" stroke={INK} />
    </g>
  )
}

function Yard({ reduce }: { reduce: boolean }) {
  return (
    <g>
      <rect x="0" y="60" width="160" height="40" fill="#3f4b3c" />
      <circle cx="130" cy="18" r="9" fill="#c9d2c5" />
      <path d="M0 60 L20 40 L36 60 Z M120 60 L136 30 L154 60 Z" fill="#2a3428" />
      <rect x="58" y="22" width="44" height="40" fill="#9aa596" stroke={INK} />
      <path d="M58 30 L102 30" stroke={INK} />
      <motion.g
        animate={reduce ? {} : { y: [24, 0, 0, 24], opacity: [0, 1, 1, 0] }}
        transition={{ duration: 6, repeat: Infinity, times: [0, 0.25, 0.75, 1] }}
      >
        <ellipse cx="80" cy="40" rx="9" ry="8" fill={INK} />
        <path d="M74 33 L72 27 L77 31 Z M86 33 L88 27 L83 31 Z" fill={INK} />
        <rect x="73" y="37" width="14" height="4" rx="2" fill="#c9d2c5" />
        <circle cx="76.5" cy="39" r="1.3" fill={INK} />
        <circle cx="83.5" cy="39" r="1.3" fill={INK} />
        <path d="M70 46 L64 50 M90 46 L96 50" stroke={INK} strokeWidth="2.5" />
      </motion.g>
    </g>
  )
}

interface Feed {
  readonly cam: string
  readonly time: string
  readonly question: ReactNode
  readonly Scene: (p: { reduce: boolean }) => ReactNode
}

const FEEDS: readonly [Feed, ...Feed[]] = [
  {
    cam: "CAM 1 KITCHEN",
    time: "02:14:07 AM",
    question: (
      <>
        Is your <b>DOG</b> eating your leftovers?
      </>
    ),
    Scene: Kitchen,
  },
  {
    cam: "CAM 2 DEN",
    time: "11:52:40 AM",
    question: (
      <>
        What does your <b>CAT</b> do while you&apos;re at work?
      </>
    ),
    Scene: Den,
  },
  {
    cam: "CAM 3 BACKYARD",
    time: "03:30:18 AM",
    question: (
      <>
        WHO is using your <b>HOT TUB</b> at night?
      </>
    ),
    Scene: Yard,
  },
]

function TinyCamera() {
  return (
    <svg className={styles.cubeArt} viewBox="0 0 40 40" aria-hidden>
      <path d="M8 14 L22 8 L34 13 L20 19 Z" fill="#f2f2f2" stroke="#333" />
      <path d="M8 14 L20 19 L20 34 L8 28 Z" fill="#cfcfcf" stroke="#333" />
      <path d="M20 19 L34 13 L34 28 L20 34 Z" fill="#a8a8a8" stroke="#333" />
      <circle cx="14" cy="23" r="4.5" fill="#222" stroke="#666" />
      <circle cx="14" cy="23" r="2" fill="#3a5fd0" />
      <circle cx="13" cy="22" r="0.8" fill="#fff" />
      <path d="M30 13 L31 3" stroke="#333" strokeWidth="1.2" />
      <circle cx="31" cy="3" r="1.2" fill="#c00" />
    </svg>
  )
}

const FEED_MS = 4000

/** The pop-under spy-camera ad, with grainy "live footage" of pets up to no good. */
function PeekaCam({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [n, setN] = useState(0)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setN((i) => (i + 1) % FEEDS.length), FEED_MS)
    return () => clearInterval(t)
  }, [reduce])
  const feed = FEEDS[n] ?? FEEDS[0]
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.top}>
        <span className={styles.logo}>
          Peeka<b>Cam</b>
          <sup>TM</sup>
        </span>
        <span className={styles.tag}>WIRELESS COLOR CAMERA</span>
      </span>

      <span className={styles.monitor}>
        <svg
          className={styles.footage}
          viewBox="0 0 160 100"
          preserveAspectRatio="none"
          aria-hidden
        >
          <defs>
            <filter id="peekacam-grain">
              <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" />
              <feColorMatrix values="0 0 0 0 0.8  0 0 0 0 0.9  0 0 0 0 0.8  0 0 0 0.55 0" />
            </filter>
          </defs>
          <rect width="160" height="100" fill="#7d8a79" />
          <motion.g
            key={n}
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.25 }}
          >
            <feed.Scene reduce={reduce} />
          </motion.g>
          <motion.rect
            x="-20"
            y="-20"
            width="200"
            height="140"
            filter="url(#peekacam-grain)"
            animate={reduce ? {} : { x: [-20, -6, -14, -2, -20], y: [-20, -8, -2, -14, -20] }}
            transition={{ duration: 1.2, repeat: Infinity, ease: "linear" }}
          />
        </svg>
        <span className={styles.scanlines} />
        {reduce ? null : (
          <motion.span
            className={styles.roll}
            animate={{ top: ["-20%", "110%"] }}
            transition={{ duration: 3.5, repeat: Infinity, ease: "linear" }}
          />
        )}
        <span className={styles.osd}>
          <span>
            <motion.i
              className={styles.rec}
              animate={reduce ? {} : { opacity: [1, 1, 0, 0] }}
              transition={{ duration: 1, repeat: Infinity, times: [0, 0.5, 0.5, 1] }}
            />
            REC
          </span>
          <span>{feed.cam}</span>
        </span>
        <span className={styles.stamp}>{feed.time}</span>
        <span className={styles.live}>ACTUAL FOOTAGE</span>
      </span>

      <span className={styles.side}>
        <span className={styles.question}>{feed.question}</span>
        <span className={styles.product}>
          <TinyCamera />
          <span className={styles.actual}>
            Smaller than a sugar cube!
            <small>(shown actual size)</small>
          </span>
        </span>
        <span className={styles.price}>
          <s>$199.95</s> <b>$79.99</b>
          <small>Buy 2, get a 3rd camera for the bird feeder FREE</small>
        </span>
        <span className={styles.order}>ORDER NOW</span>
      </span>
    </button>
  )
}

export default defineAd({
  id: "peekacam",
  advertiser: "PeekaCam Wireless Inc.",
  href: "http://peekacam-wireless.com/order.php?promo=POPUNDER",
  formats: ["box", "popup", "preroll"],
  weight: 2,
  Ad: PeekaCam,
})
