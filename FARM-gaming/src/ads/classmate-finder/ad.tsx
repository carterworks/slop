import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { defineAd, type AdProps } from "../contract.ts"
import styles from "./ad.module.css"

interface Kid {
  readonly name: string
  readonly hair: "feathered" | "mullet" | "perm" | "flat" | "bowl" | "side"
  readonly tone: string
  readonly shade: string
  readonly glasses?: boolean
  readonly caption: string
}

const KIDS: readonly [Kid, ...Kid[]] = [
  {
    name: "Doug Fenske",
    hair: "mullet",
    tone: "#e6c39f",
    shade: "#6b4a2b",
    caption: "Has viewed your profile 41 times",
  },
  {
    name: "Tammy Rourke",
    hair: "perm",
    tone: "#f0cfae",
    shade: "#b8862e",
    caption: "Still has your Walkman",
  },
  {
    name: "Gil Ostrowski",
    hair: "flat",
    tone: "#a87a55",
    shade: "#1c1410",
    glasses: true,
    caption: "Wants his calculator back",
  },
  {
    name: "Renee Paquin",
    hair: "feathered",
    tone: "#f3d5b8",
    shade: "#3a2516",
    caption: "Signed your yearbook TWICE",
  },
  {
    name: "Marcus Bell",
    hair: "side",
    tone: "#7a5236",
    shade: "#120c08",
    caption: "Owns a boat now",
  },
  {
    name: "Wendell Pike",
    hair: "bowl",
    tone: "#ecc8a4",
    shade: "#8e5a2a",
    glasses: true,
    caption: "Remembers what you did at prom",
  },
]

const HAIR: Record<Kid["hair"], string> = {
  feathered: "M7 18 Q6 6 20 5 Q34 6 33 18 Q31 12 26 12 Q22 9 20 12 Q17 9 14 12 Q9 12 7 18 Z",
  mullet:
    "M9 16 Q9 5 20 5 Q31 5 31 16 Q27 11 20 11 Q13 11 9 16 Z M9 16 L7 30 L12 26 Z M31 16 L33 30 L28 26 Z",
  perm: "M6 22 Q3 8 12 6 Q15 1 20 3 Q25 1 28 6 Q37 8 34 22 Q35 28 31 30 L30 14 Q20 9 10 14 L9 30 Q5 28 6 22 Z",
  flat: "M9 13 L9 6 L31 6 L31 13 Q20 11 9 13 Z",
  bowl: "M8 17 Q8 4 20 4 Q32 4 32 17 L28 15 L20 14 L12 15 Z",
  side: "M9 15 Q9 5 20 5 Q31 5 31 14 Q24 9 13 12 Q11 13 9 15 Z",
}

function Portrait({ kid }: { kid: Kid }) {
  return (
    <svg className={styles.face} viewBox="0 0 40 44" aria-hidden>
      <rect width="40" height="44" fill="#9fb3c8" />
      <rect width="40" height="44" fill="url(#cf-backdrop)" />
      <path d="M2 44 Q4 33 20 32 Q36 33 38 44 Z" fill="#2b3550" />
      <path d="M16 32 L20 39 L24 32 Z" fill="#f4f4f4" />
      <rect x="16.5" y="25" width="7" height="8" fill={kid.tone} />
      <ellipse cx="20" cy="18" rx="10" ry="12" fill={kid.tone} />
      <path d={HAIR[kid.hair]} fill={kid.shade} />
      <circle cx="16" cy="18" r="1.2" fill="#1a1a1a" />
      <circle cx="24" cy="18" r="1.2" fill="#1a1a1a" />
      {kid.glasses ? (
        <g fill="none" stroke="#3a2a1a" strokeWidth="1">
          <rect x="12" y="15.5" width="7" height="5.5" rx="1.5" />
          <rect x="21" y="15.5" width="7" height="5.5" rx="1.5" />
          <path d="M19 18 L21 18" />
        </g>
      ) : null}
      <path d="M16 24 Q20 27 24 24" fill="none" stroke="#7a3a2a" strokeWidth="1" />
    </svg>
  )
}

const VISIBLE = { box: 4, popup: 6, leaderboard: 5 } as const

/** "Somebody from your class is looking for you!" on yearbook paper, with a different somebody every few seconds. */
function ClassmateFinder({ format, click }: AdProps) {
  const reduce = useReducedMotion() ?? false
  const [pick, setPick] = useState(0)
  const count = VISIBLE[format === "box" || format === "popup" ? format : "leaderboard"]
  useEffect(() => {
    if (reduce) return
    const t = setInterval(() => setPick((p) => (p + 1) % count), 2200)
    return () => clearInterval(t)
  }, [reduce, count])
  const kids = KIDS.slice(0, count)
  const found = kids[pick] ?? KIDS[0]
  return (
    <button type="button" className={styles.ad} data-format={format} onClick={click}>
      <svg width="0" height="0" className={styles.defs} aria-hidden>
        <defs>
          <radialGradient id="cf-backdrop" cx="50%" cy="35%" r="70%">
            <stop offset="0" stopColor="#d9e4ef" stopOpacity="0.9" />
            <stop offset="1" stopColor="#5f7894" stopOpacity="0.9" />
          </radialGradient>
        </defs>
      </svg>
      <span className={styles.masthead}>
        <span className={styles.logo}>
          Alumni<b>Lookup</b>
          <small>.com</small>
        </span>
        <span className={styles.crest}>CLASS OF &apos;87</span>
      </span>
      <span className={styles.page}>
        <span className={styles.grid}>
          {kids.map((kid, i) => (
            <span key={kid.name} className={styles.cell} data-picked={i === pick}>
              <span className={styles.photo}>
                <Portrait kid={kid} />
                {i === pick ? (
                  <svg className={styles.ring} viewBox="0 0 40 44" aria-hidden>
                    <motion.ellipse
                      cx="20"
                      cy="21"
                      rx="17"
                      ry="19"
                      fill="none"
                      stroke="#e00000"
                      strokeWidth="2.5"
                      initial={reduce ? false : { pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 0.5, ease: [0.19, 1, 0.22, 1] }}
                    />
                  </svg>
                ) : null}
              </span>
              <span className={styles.name}>{kid.name.replace(/ (.).*/, " $1.")}</span>
            </span>
          ))}
        </span>
        <span className={styles.pitch}>
          <span className={styles.head}>Someone from your class is looking for YOU!</span>
          <motion.span
            key={found.name}
            className={styles.note}
            initial={reduce ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: [0.19, 1, 0.22, 1] }}
          >
            <b>{found.name}:</b> {found.caption}
          </motion.span>
          <span className={styles.search}>
            <span className={styles.field}>Your high school...</span>
            <span className={styles.year}>1987</span>
            <span className={styles.go}>Find Them!</span>
          </span>
          <span className={styles.members}>
            Over 31,000,000 members! See who went bald, who got rich and who still lives with their
            mom.
          </span>
        </span>
      </span>
    </button>
  )
}

export default defineAd({
  id: "classmate-finder",
  advertiser: "AlumniLookup.com",
  href: "http://alumnilookup.com/search.cgi?class=1987&upgrade=gold",
  formats: ["leaderboard", "box", "popup"],
  Ad: ClassmateFinder,
})
