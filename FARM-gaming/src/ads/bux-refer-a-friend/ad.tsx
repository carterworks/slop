import "@fontsource/anton/400.css"
import "@fontsource/comic-neue/700.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

const ROWS = 4

function Starburst() {
  const points = Array.from({ length: 32 }, (_, i) => {
    const r = i % 2 === 0 ? 50 : 38
    const a = (i / 32) * Math.PI * 2
    return `${50 + r * Math.cos(a)},${50 + r * Math.sin(a)}`
  }).join(" ")
  return (
    <svg className={styles.burstArt} viewBox="0 0 100 100" aria-hidden>
      <polygon points={points} fill="#ffe600" stroke="#e8001c" strokeWidth="2" />
    </svg>
  )
}

function Person({ x, y, you = false }: { x: number; y: number; you?: boolean }) {
  const fill = you ? "#e8001c" : "#1438d6"
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle cx="0" cy="-5" r="3" fill={fill} />
      <path d="M-4 3 Q0 -3 4 3 Z" fill={fill} />
    </g>
  )
}

/**
 * You refer 3 friends, they each refer 3... The diagram builds row by row, and the
 * copy insists it is a triangle.
 */
function Pyramid({ rows }: { rows: number }) {
  const people = []
  for (let r = 0; r < ROWS; r++) {
    const n = 2 * r + 1
    for (let i = 0; i < n; i++) {
      people.push(
        <motion.g
          key={`${r}-${i}`}
          initial={false}
          animate={{ opacity: r < rows ? 1 : 0.12 }}
          transition={{ duration: 0.25 }}
        >
          <Person x={50 + (i - (n - 1) / 2) * 11} y={14 + r * 14} you={r === 0} />
        </motion.g>,
      )
    }
  }
  return (
    <svg className={styles.pyramid} viewBox="0 0 100 64" aria-hidden>
      <path d="M50 2 L96 62 H4 Z" fill="#fff8b0" stroke="#e8001c" strokeWidth="1.2" />
      {people}
    </svg>
  )
}

/** BuxBonanza advertising itself on its own site, which its sponsors pay for. */
function ReferAFriend({ format, click }: AdProps) {
  const reduce = useReducedMotion()
  const [rows, setRows] = useState(reduce ? ROWS : 1)
  const [members, setMembers] = useState(2_481_096)
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => {
      setRows((r) => (r >= ROWS + 1 ? 1 : r + 1))
      setMembers((m) => m + 3 + Math.floor(Math.random() * 9))
    }, 800)
    return () => clearInterval(t)
  }, [reduce])
  const wide = format === "leaderboard"
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.head}>
        <span className={styles.refer}>REFER A FRIEND,</span>
        <span className={styles.get}>
          get <span className={styles.amount}>100 BUX</span>!!!
        </span>
      </span>
      <motion.span
        className={styles.burst}
        animate={reduce ? {} : { rotate: [0, 8, 0, -8, 0], scale: [1, 1.06, 1, 1.06, 1] }}
        transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
      >
        <Starburst />
        <span className={styles.burstText}>
          PER
          <br />
          FRIEND!
        </span>
      </motion.span>
      {wide ? null : (
        <>
          <span className={styles.diagram}>
            <Pyramid rows={reduce ? ROWS : rows} />
            <span className={styles.caption}>
              It&apos;s NOT a pyramid. It&apos;s a TRIANGLE of OPPORTUNITY!!
            </span>
          </span>
          <span className={styles.pitch}>
            Every friend you bring sees our SPONSORS&apos; ads, and our SPONSORS pay YOU!!! The more
            friends, the more ads, the more BUX!!!
          </span>
          <span className={styles.quote}>
            &quot;I referred my whole church group AND my mailman!! 4,100 BUX!!!&quot;
            <b> - Brenda, Gold Member</b>
          </span>
        </>
      )}
      <span className={styles.members}>
        {members.toLocaleString("en-US")} MEMBERS AND COUNTING!!
      </span>
      <motion.span
        className={styles.cta}
        animate={reduce ? {} : { scale: [1, 1.08, 1] }}
        transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
      >
        TELL YOUR FRIENDS NOW!!!
      </motion.span>
      {wide ? null : <span className={styles.fine}>LIMITED TIME!!! Friends must be real.*</span>}
    </button>
  )
}

export default defineAd({
  id: "bux-refer-a-friend",
  advertiser: "BuxBonanza.biz",
  href: "http://buxbonanza.biz/",
  formats: ["preroll", "popup", "leaderboard"],
  Ad: ReferAFriend,
})
