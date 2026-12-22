import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

interface Testimonial {
  readonly quote: string
  readonly who: string
  readonly hair: string
  readonly tone: string
}

const TESTIMONIALS: readonly [Testimonial, ...Testimonial[]] = [
  {
    quote: "I made $4,872 my first month and never left my kitchen table!",
    who: "Darlene P., Tulsa OK",
    hair: "#8a5a2b",
    tone: "#f0cfae",
  },
  {
    quote: "All I do is mail this same letter to people like YOU. It works!!",
    who: "Ron V., Boise ID",
    hair: "#3a2a1a",
    tone: "#c79a72",
  },
  {
    quote: "My husband laughed. Now he stuffs envelopes for ME.",
    who: "Pam & Gary W., Dayton OH",
    hair: "#d9b24a",
    tone: "#f3d5b8",
  },
]

function Snapshot({ who }: { who: Testimonial }) {
  return (
    <svg className={styles.snapArt} viewBox="0 0 40 36" aria-hidden>
      <rect width="40" height="36" fill="#a9c3d6" />
      <rect y="24" width="40" height="12" fill="#b07a44" />
      <rect x="2" y="25" width="36" height="2" fill="#8a5a2b" />
      <path d="M6 36 Q8 24 20 23 Q32 24 34 36 Z" fill="#c0392b" />
      <ellipse cx="20" cy="14" rx="7" ry="8" fill={who.tone} />
      <path d="M12 15 Q11 4 20 4 Q29 4 28 15 Q26 9 20 9 Q14 9 12 15 Z" fill={who.hair} />
      <circle cx="17.5" cy="14" r="1" fill="#222" />
      <circle cx="22.5" cy="14" r="1" fill="#222" />
      <path d="M16 18 Q20 21.5 24 18" fill="none" stroke="#7a2a1a" strokeWidth="1" />
      <rect x="27" y="26" width="9" height="6" fill="#fff" stroke="#999" strokeWidth="0.5" />
      <path d="M27 26 L31.5 29.5 L36 26" fill="none" stroke="#999" strokeWidth="0.5" />
      <rect x="3" y="27" width="8" height="5" fill="#fff" stroke="#999" strokeWidth="0.5" />
      <path d="M3 27 L7 30 L11 27" fill="none" stroke="#999" strokeWidth="0.5" />
    </svg>
  )
}

const QUOTE_MS = 3800
const TARGET = 5000

/** The photocopied "I make $5,000 a month from home!" flyer, where the job is mailing out the flyer. */
function KitchenTableCash({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [n, setN] = useState(0)
  const [cash, setCash] = useState(reduce ? TARGET : 0)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setN((i) => (i + 1) % TESTIMONIALS.length), QUOTE_MS)
    return () => clearInterval(t)
  }, [reduce])
  useEffect(() => {
    if (reduce || cash >= TARGET) return
    const t = setTimeout(() => setCash((c) => Math.min(TARGET, c + 125)), 40)
    return () => clearTimeout(t)
  }, [reduce, cash])
  const said = TESTIMONIALS[n] ?? TESTIMONIALS[0]
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.pad}>
        <span className={styles.tape} />
        <span className={styles.hand}>
          <motion.span
            className={styles.line}
            initial={reduce ? false : { clipPath: "inset(0 100% 0 0)" }}
            animate={{ clipPath: "inset(0 0% 0 0)" }}
            transition={{ duration: 0.9, ease: "linear" }}
          >
            Work from HOME!
          </motion.span>
          <span className={styles.earn}>
            Earn{" "}
            <span className={styles.amount}>
              ${cash.toLocaleString("en-US")}
              <svg
                className={styles.circle}
                viewBox="0 0 100 40"
                preserveAspectRatio="none"
                aria-hidden
              >
                <motion.path
                  d="M8 22 Q6 4 50 4 Q96 4 94 20 Q92 37 48 37 Q6 36 10 16 Q14 8 30 6"
                  fill="none"
                  stroke="#d0103a"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  initial={reduce ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ delay: 1.3, duration: 0.7, ease: "easeOut" }}
                />
              </svg>
            </span>
            <span className={styles.per}>/month!</span>
          </span>
          <span className={styles.list}>
            <span>No experience!</span>
            <span>No boss!</span>
            <span>No pants!!</span>
          </span>
        </span>
        <span className={styles.sign}>
          - Brenda <small>(I really do this!!)</small>
        </span>
      </span>

      <span className={styles.proof}>
        <motion.span
          key={said.who}
          className={styles.polaroid}
          initial={reduce ? false : { opacity: 0, rotate: 6, y: -6 }}
          animate={{ opacity: 1, rotate: n % 2 === 0 ? -3 : 2.5, y: 0 }}
          transition={{ duration: 0.4, ease: [0.19, 1, 0.22, 1] }}
        >
          <Snapshot who={said} />
          <span className={styles.quote}>&ldquo;{said.quote}&rdquo;</span>
          <span className={styles.who}>{said.who}</span>
        </motion.span>
        <span className={styles.check}>
          <span className={styles.checkTop}>
            <span>KITCHEN TABLE CASH SYSTEMS</span>
            <span>No. 0001</span>
          </span>
          <span className={styles.payTo}>
            PAY TO THE ORDER OF <u>YOU!!</u>
          </span>
          <span className={styles.checkSum}>$5,000.00</span>
          <span className={styles.memo}>MEMO: envelopes</span>
          <span className={styles.sample}>SAMPLE</span>
        </span>
        <span className={styles.kit}>
          <span className={styles.cta}>Rush Me The FREE Kit!</span>
          <span className={styles.fine}>
            Kit is free. Envelopes, stamps and the $39.95 binder are extra.
          </span>
        </span>
      </span>
    </button>
  )
}

export default defineAd({
  id: "kitchen-table-cash",
  advertiser: "Kitchen Table Cash Systems",
  href: "http://kitchentablecash.net/brenda/freekit.html",
  formats: ["box", "skyscraper", "preroll"],
  Ad: KitchenTableCash,
})
