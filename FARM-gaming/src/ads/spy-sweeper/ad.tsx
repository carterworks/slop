import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const PATHS = [
  "C:\\WINDOWS\\system32\\drivers\\etc\\hosts",
  "C:\\Documents and Settings\\Owner\\Cookies\\",
  "C:\\Program Files\\Messenger\\buddies.dat",
  "C:\\WINDOWS\\Temp\\~DF3A91.tmp",
  "C:\\My Documents\\My Pictures\\vacation\\",
  "C:\\WINDOWS\\system32\\kernel32.dll",
  "C:\\Program Files\\Solitaire\\scores.dat",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Run\\",
]

const SPIES = [
  "Spy.Cookie.OatmealRaisin",
  "Trojan.HomepageNapper.B",
  "Keylogger.ReadsOverShoulder",
  "Dialer.LongDistance.Tonga",
  "Spy.Neighbor.Gary.exe",
  "Adware.WinkingPenguin",
  "Worm.Gummy.32",
  "Spy.WebcamPeeper.Pro",
  "Tracker.KnowsYourMiddleName",
  "Trojan.Horse.ActualHorse",
]

// Lines of the found list each format has room for.
const LIST_ROWS = { leaderboard: 0, popup: 4, preroll: 6 } as const
const PASSES = 9
const TICK_MS = 180

function Magnifier() {
  return (
    <svg className={styles.logoArt} viewBox="0 0 40 40" aria-hidden>
      <circle cx="16" cy="16" r="11" fill="#bfe8ff" stroke="#fff" strokeWidth="3.5" />
      <circle cx="16" cy="16" r="11" fill="none" stroke="#00337a" strokeWidth="1.2" />
      <path d="M24 24 L36 36" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
      <path d="M24.5 24.5 L35.5 35.5" stroke="#c8102e" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M10 18 Q12 11 18 10" stroke="#fff" strokeWidth="2" fill="none" />
      <ellipse cx="16" cy="18" rx="5" ry="2.4" fill="#222" />
      <rect x="13" y="12.5" width="6" height="4.5" rx="1" fill="#222" />
    </svg>
  )
}

function SpySweeper({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [step, setStep] = useState(118)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setStep((s) => s + 1), TICK_MS)
    return () => clearInterval(t)
  }, [reduce])

  const progress = step % 50
  const percent = Math.min(100, progress * 2 + 2)
  // The scan never comes back clean: every pass "finds" more, and there's always another pass.
  const pass = (Math.floor(step / 50) % (PASSES - 1)) + 1
  const spies = 1180 + step * 7 + (step % 3)
  const rows = LIST_ROWS[format === "popup" || format === "preroll" ? format : "leaderboard"]
  const found = Array.from(
    { length: rows },
    (_, i) => SPIES[((step / 4 + i) % SPIES.length) | 0] ?? "",
  )
  const path = PATHS[(step >> 1) % PATHS.length] ?? ""

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the whole creative clicks through like a real banner; the buttons inside are the keyboard path, and their clicks bubble here
    <div className={styles.ad} data-format={format} onClick={click}>
      <div className={styles.head}>
        <Magnifier />
        <div className={styles.brand}>
          <span className={styles.name}>
            Spy<i>Mop</i> <small>Pro 4.0</small>
          </span>
          <span className={styles.tag}>FREE Spyware Scan</span>
        </div>
      </div>

      <div className={styles.scan}>
        <span className={styles.status}>
          Scanning ({pass} of {PASSES}): <span className={styles.path}>{path}</span>
        </span>
        <div className={styles.bar}>
          <progress className={styles.fill} aria-label="Scan progress" max={100} value={percent} />
          <span className={styles.pct} aria-hidden="true">
            {percent}%
          </span>
        </div>
        {rows > 0 ? (
          <ul className={styles.list}>
            {found.map((s, i) => (
              <li key={`${step}-${i}`}>
                <span className={styles.threat}>HIGH</span>
                {s}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className={styles.side}>
        <span className={styles.foundLabel}>SPIES FOUND:</span>
        <motion.span
          key={reduce ? 0 : spies}
          className={styles.found}
          initial={reduce ? false : { scale: 1.25 }}
          animate={{ scale: 1 }}
          transition={{ duration: 0.16, ease: [0.19, 1, 0.22, 1] }}
        >
          {spies.toLocaleString("en-US")}
        </motion.span>
        <button type="button" className={styles.cta}>
          REMOVE ALL SPIES
        </button>
      </div>
    </div>
  )
}

export default defineAd({
  id: "spy-sweeper",
  advertiser: "MopUp Software Ltd.",
  href: "http://spymop-pro.com/free_scan.exe",
  formats: ["leaderboard", "popup", "preroll"],
  Ad: SpySweeper,
})
