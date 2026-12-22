import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

type Pt = readonly [number, number]
interface Pose {
  readonly lh: Pt
  readonly le: Pt
  readonly re: Pt
  readonly rh: Pt
  readonly lf: Pt
  readonly lk: Pt
  readonly rk: Pt
  readonly rf: Pt
}

const flip = ([x, y]: Pt): Pt => [40 - x, y]
const mirror = (p: Pose): Pose => ({
  lh: flip(p.rh),
  le: flip(p.re),
  re: flip(p.le),
  rh: flip(p.lh),
  lf: flip(p.rf),
  lk: flip(p.rk),
  rk: flip(p.lk),
  rf: flip(p.lf),
})

const KICK: Pose = {
  lh: [7, 3],
  le: [11, 11],
  re: [29, 21],
  rh: [33, 28],
  lf: [12, 55],
  lk: [15, 44],
  rk: [28, 40],
  rf: [35, 45],
}
const SPREAD: Pose = {
  lh: [3, 13],
  le: [11, 17],
  re: [29, 17],
  rh: [37, 13],
  lf: [9, 55],
  lk: [14, 44],
  rk: [26, 44],
  rf: [31, 55],
}
const STEPS = [KICK, SPREAD, mirror(KICK), SPREAD, KICK]

const pt = (p: Pt) => `${p[0]} ${p[1]}`
// Same command list in every pose, so motion can tween the `d` strings point by point.
const arms = (p: Pose) => `M${pt(p.lh)} L${pt(p.le)} L20 17 L${pt(p.re)} L${pt(p.rh)}`
const legs = (p: Pose) => `M${pt(p.lf)} L${pt(p.lk)} L20 33 L${pt(p.rk)} L${pt(p.rf)}`

const JIG = { duration: 1.3, repeat: Infinity, ease: "easeInOut" } as const

function Dancer({ reduce }: { reduce: boolean }) {
  return (
    <svg className={styles.dancerArt} viewBox="0 -4 40 64" aria-hidden>
      <ellipse cx="20" cy="57" rx="13" ry="2.5" fill="#0b3d0b" opacity="0.2" />
      <motion.g animate={reduce ? {} : { y: [0, -2, 0, -2, 0] }} transition={JIG}>
        <g stroke="#111" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <motion.path
            d={legs(KICK)}
            strokeWidth="4.5"
            animate={reduce ? {} : { d: STEPS.map(legs) }}
            transition={JIG}
          />
          <path d="M20 15 L20 33" strokeWidth="8" />
          <motion.path
            d={arms(KICK)}
            strokeWidth="4"
            animate={reduce ? {} : { d: STEPS.map(arms) }}
            transition={JIG}
          />
        </g>
        <circle cx="20" cy="8" r="5" fill="#111" />
        <path d="M12.5 3.5 L27.5 3.5 L25 2.5 L24 -3 L16 -3 L15 2.5 Z" fill="#111" />
      </motion.g>
    </svg>
  )
}

function House() {
  return (
    <svg className={styles.houseArt} viewBox="0 0 24 22" aria-hidden>
      <path d="M2 11 L12 2 L22 11" stroke="#c40000" strokeWidth="2.5" fill="none" />
      <rect x="5" y="10" width="14" height="11" fill="#1f7a1f" stroke="#0b3d0b" />
      <text x="12" y="19.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">
        $
      </text>
    </svg>
  )
}

const START_TENTHS = 64
const LOW_TENTHS = 9

/** The dancing-man mortgage banner of 2005: rates fall in front of you while he jigs about it. */
function ShimmyMortgage({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [tenths, setTenths] = useState(reduce ? LOW_TENTHS : START_TENTHS)
  useEffect(() => {
    if (reduce || tenths <= LOW_TENTHS) return
    const t = setTimeout(() => setTenths((n) => n - 1), 45)
    return () => clearTimeout(t)
  }, [reduce, tenths])
  const rate = `${Math.floor(tenths / 10)}.${tenths % 10}`
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <span className={styles.logo}>
        <House />
        <span className={styles.logoText}>
          Shimmy<b>Home Lending</b>
        </span>
      </span>
      <span className={styles.pitch}>
        <span className={styles.head}>Mortgage rates have DROPPED!</span>
        <span className={styles.rate}>
          Rates as low as <b data-low={tenths <= LOW_TENTHS}>{rate}%!!</b>
        </span>
      </span>
      <span className={styles.dancer}>
        <Dancer reduce={reduce} />
      </span>
      <span className={styles.form}>
        <span className={styles.label}>Calculate your new payment:</span>
        <span className={styles.select}>
          Select your state
          <i className={styles.arrow} />
        </span>
        <span className={styles.go}>GO!</span>
      </span>
      <span className={styles.fine}>
        *0.9% APR applies to loans of $40 or less. Our loan officers dance like this when you call.
      </span>
    </button>
  )
}

export default defineAd({
  id: "shimmy-mortgage",
  advertiser: "Shimmy Home Lending",
  href: "http://shimmyhomelending.com/rates.asp?state=&dance=1",
  formats: ["banner", "leaderboard", "skyscraper"],
  weight: 2,
  Ad: ShimmyMortgage,
})
