import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useState, type JSX } from "react"
import { press, useGameKeys } from "../input.ts"
import { HOLES, type BonkAction, type BonkResult, type BonkState, type Critter } from "./model.ts"
import styles from "./BonkView.module.css"

const FEEDBACK_MS = 650
const SNAP = [0.2, 0.9, 0.3, 1] as const

const NAMES: Record<Critter, string> = {
  gopher: "gopher",
  golden: "golden gopher",
  cat: "the office cat",
}

const VICTIM: Record<BonkResult, Critter | null> = {
  hit: "gopher",
  golden: "golden",
  cat: "cat",
  whiff: null,
}

// Numpad keys follow the numpad's own layout (7 8 9 on top) so they land where you'd expect.
const NUMPAD: Record<string, number> = {
  Numpad7: 0,
  Numpad8: 1,
  Numpad9: 2,
  Numpad4: 3,
  Numpad5: 4,
  Numpad6: 5,
  Numpad1: 6,
  Numpad2: 7,
  Numpad3: 8,
}

function holeForKey(e: KeyboardEvent): number | null {
  const pad = NUMPAD[e.code]
  if (pad !== undefined) return pad
  const m = /^Digit([1-9])$/.exec(e.code)
  return m?.[1] ? Number(m[1]) - 1 : null
}

// The pop-up shows what the bonk actually earned, read from the score so combo bonuses
// stay in the model instead of being re-derived here.
function useScoreDelta(score: number) {
  const [prev, setPrev] = useState({ score, delta: 0 })
  if (prev.score !== score) {
    setPrev({ score, delta: score - prev.score })
    return score - prev.score
  }
  return prev.delta
}

export function BonkView(props: { state: BonkState; act: (a: BonkAction) => void }): JSX.Element {
  const { state, act } = props
  useGameKeys((e) => {
    const hole = holeForKey(e)
    if (hole === null) return false
    act({ bonk: hole })
    return true
  })
  const delta = useScoreDelta(state.score)

  const last = state.lastBonk
  const fresh = last !== null && state.t - last.at < FEEDBACK_MS ? last : null

  return (
    <div className={styles.room}>
      <div className={styles.wall} aria-hidden>
        <Rack />
        <Rack />
        <Rack />
        <Rack />
        <Rack />
      </div>
      <div className={styles.grid}>
        {Array.from({ length: HOLES }, (_, i) => {
          const who = state.holes[i] ?? null
          const hit = fresh?.hole === i ? fresh : null
          return (
            <button
              key={i}
              type="button"
              className={styles.hole}
              aria-label={`Hole ${i + 1}${who ? `, ${NAMES[who.kind]}` : ""}`}
              {...press(() => act({ bonk: i }))}
            >
              <span className={styles.tile} aria-hidden />
              <span className={styles.key} aria-hidden>
                {i + 1}
              </span>
              <span className={styles.pit} aria-hidden>
                {who ? (
                  <span key={who.id} className={styles.critter}>
                    {who.kind === "cat" ? <Cat /> : <Gopher golden={who.kind === "golden"} />}
                  </span>
                ) : null}
                {hit && VICTIM[hit.result] ? (
                  <Squashed key={hit.at} kind={VICTIM[hit.result] ?? "gopher"} />
                ) : null}
              </span>
              <span className={styles.mound} aria-hidden />
              <AnimatePresence>
                {hit ? <Impact key={hit.at} result={hit.result} delta={delta} /> : null}
              </AnimatePresence>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Squashed({ kind }: { kind: Critter }) {
  const reduce = useReducedMotion()
  return (
    <motion.span
      className={styles.squashed}
      initial={reduce ? { opacity: 1 } : { scaleX: 1, scaleY: 1, y: "0%" }}
      animate={
        reduce
          ? { opacity: 0 }
          : {
              scaleX: [1, 1.3, 1.25, 1.2],
              scaleY: [1, 0.5, 0.5, 0.45],
              y: ["0%", "0%", "0%", "75%"],
            }
      }
      transition={
        reduce
          ? { duration: 0.25, delay: 0.1 }
          : { duration: 0.28, times: [0, 0.25, 0.6, 1], ease: "easeOut" }
      }
    >
      {kind === "cat" ? <Cat /> : <Gopher golden={kind === "golden"} dizzy />}
    </motion.span>
  )
}

// Offsets are in % of the star's own width, so they scale with the hole.
const STARS = [
  [-150, -120, -40],
  [140, -130, 50],
  [-190, 10, -70],
  [180, 0, 80],
  [0, -190, 20],
] as const

function Impact({ result, delta }: { result: BonkResult; delta: number }) {
  const reduce = useReducedMotion()
  // Captured once so a later escape (combo reset) can't rewrite the number mid-pop.
  const [points] = useState(() =>
    result === "cat" ? "-25" : result === "whiff" ? null : `+${delta}`,
  )
  const good = result === "hit" || result === "golden"
  return (
    <motion.span
      className={styles.impact}
      aria-hidden
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: "-12%" }}
      transition={{ duration: 0.15, ease: "easeOut" }}
    >
      <motion.span
        className={styles.mallet}
        initial={reduce ? { opacity: 1 } : { rotate: -75, opacity: 1 }}
        animate={reduce ? { opacity: 0 } : { rotate: [-75, 8, 0, 0], opacity: [1, 1, 1, 0] }}
        transition={
          reduce
            ? { duration: 0.2, delay: 0.1 }
            : { duration: 0.28, times: [0, 0.3, 0.6, 1], ease: "easeOut" }
        }
      >
        <Mallet />
      </motion.span>
      {good
        ? STARS.map(([x, y, r], i) => (
            <motion.span
              key={i}
              className={styles.star}
              data-gold={result === "golden" || undefined}
              initial={reduce ? { opacity: 1 } : { x: "0%", y: "0%", scale: 0.6, opacity: 1 }}
              animate={
                reduce
                  ? { opacity: 0 }
                  : {
                      x: `${x}%`,
                      y: `${y}%`,
                      scale: 1,
                      rotate: r,
                      opacity: [1, 1, 0],
                    }
              }
              style={reduce ? { translate: `${x / 2}% ${y / 2}%` } : {}}
              transition={{ duration: 0.28, ease: SNAP }}
            >
              <Star />
            </motion.span>
          ))
        : null}
      {result === "whiff" ? (
        <motion.span
          className={styles.dust}
          initial={reduce ? { opacity: 0.9 } : { opacity: 0.9, scale: 0.7 }}
          animate={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.2 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        />
      ) : null}
      {points ? (
        <motion.span
          className={styles.points}
          data-result={result}
          initial={reduce ? { opacity: 0 } : { y: "10%", scale: 1.4 }}
          animate={reduce ? { opacity: 1 } : { y: "-30%", scale: 1 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          {result === "cat" ? <small>MEOW!</small> : null}
          {result === "golden" ? <small>JACKPOT!</small> : null}
          {points}
        </motion.span>
      ) : null}
    </motion.span>
  )
}

export function Rack() {
  return (
    <svg className={styles.rack} viewBox="0 0 40 100" preserveAspectRatio="none">
      <rect
        x="2"
        y="2"
        width="36"
        height="98"
        rx="3"
        fill="#3a4a8c"
        stroke="#000"
        strokeWidth="3"
      />
      {[10, 30, 50, 70].map((y) => (
        <g key={y}>
          <rect
            x="7"
            y={y}
            width="26"
            height="13"
            rx="2"
            fill="#5a6fd0"
            stroke="#000"
            strokeWidth="2"
          />
          <circle cx="12" cy={y + 6.5} r="2.2" fill="#7cff00" stroke="#000" />
          <circle
            cx="19"
            cy={y + 6.5}
            r="2.2"
            fill={y % 20 === 10 ? "#ff3b3b" : "#ffe600"}
            stroke="#000"
          />
        </g>
      ))}
    </svg>
  )
}

export function Mallet() {
  return (
    <svg viewBox="0 0 60 60" className={styles.malletArt}>
      <rect
        x="26"
        y="20"
        width="8"
        height="38"
        rx="3"
        fill="#e0a050"
        stroke="#000"
        strokeWidth="3"
      />
      <rect
        x="6"
        y="4"
        width="48"
        height="22"
        rx="6"
        fill="#d4282e"
        stroke="#000"
        strokeWidth="3.5"
      />
      <rect x="10" y="7" width="40" height="5" rx="2" fill="#ff8a8a" />
      <rect x="2" y="6" width="8" height="18" rx="3" fill="#ffe600" stroke="#000" strokeWidth="3" />
      <rect
        x="50"
        y="6"
        width="8"
        height="18"
        rx="3"
        fill="#ffe600"
        stroke="#000"
        strokeWidth="3"
      />
    </svg>
  )
}

function Star() {
  return (
    <svg viewBox="0 0 20 20" width="100%" height="100%">
      <path
        d="M10 1 L12.6 7 L19 7.4 L14 11.6 L15.6 18 L10 14.4 L4.4 18 L6 11.6 L1 7.4 L7.4 7 Z"
        fill="currentColor"
        stroke="#000"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function Gopher({ golden, dizzy = false }: { golden: boolean; dizzy?: boolean }) {
  const fur = golden ? "#ffd400" : "#b8742e"
  const shade = golden ? "#fff2a0" : "#f0c890"
  return (
    <svg viewBox="0 0 100 100" className={styles.art}>
      {golden ? (
        <path
          d="M30 14 L38 2 L46 14 L54 2 L62 14 L70 2 L70 20 L30 20 Z"
          fill="#ffe600"
          stroke="#000"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      ) : null}
      <ellipse cx="50" cy="72" rx="40" ry="44" fill={fur} stroke="#000" strokeWidth="5" />
      <circle cx="18" cy="34" r="10" fill={fur} stroke="#000" strokeWidth="5" />
      <circle cx="18" cy="34" r="4" fill="#ff8fb0" />
      <circle cx="82" cy="34" r="10" fill={fur} stroke="#000" strokeWidth="5" />
      <circle cx="82" cy="34" r="4" fill="#ff8fb0" />
      <ellipse cx="50" cy="78" rx="24" ry="20" fill={shade} />
      {dizzy ? (
        <path
          d="M28 40 L42 54 M42 40 L28 54 M58 40 L72 54 M72 40 L58 54"
          stroke="#000"
          strokeWidth="5"
          strokeLinecap="round"
        />
      ) : (
        <>
          <ellipse cx="36" cy="47" rx="10" ry="11" fill="#fff" stroke="#000" strokeWidth="3.5" />
          <ellipse cx="64" cy="47" rx="10" ry="11" fill="#fff" stroke="#000" strokeWidth="3.5" />
          <circle cx="39" cy="50" r="5" fill="#000" />
          <circle cx="61" cy="50" r="5" fill="#000" />
          <circle cx="40.5" cy="48" r="1.6" fill="#fff" />
          <circle cx="62.5" cy="48" r="1.6" fill="#fff" />
        </>
      )}
      <ellipse cx="50" cy="64" rx="9" ry="6" fill="#ff5c8a" stroke="#000" strokeWidth="3.5" />
      <rect
        x="42"
        y="71"
        width="7"
        height="11"
        rx="1"
        fill="#fff"
        stroke="#000"
        strokeWidth="2.5"
      />
      <rect
        x="51"
        y="71"
        width="7"
        height="11"
        rx="1"
        fill="#fff"
        stroke="#000"
        strokeWidth="2.5"
      />
    </svg>
  )
}

export function Cat() {
  return (
    <svg viewBox="0 0 100 100" className={styles.art}>
      <path
        d="M14 46 L18 6 L40 28 L60 28 L82 6 L86 46 Z"
        fill="#ff9a1f"
        stroke="#000"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <ellipse cx="50" cy="66" rx="40" ry="38" fill="#ff9a1f" stroke="#000" strokeWidth="5" />
      <path d="M24 16 L36 30 L22 34 Z M76 16 L64 30 L78 34 Z" fill="#ff7aa8" />
      <path d="M40 34 L44 46 M50 32 L50 46 M60 34 L56 46" stroke="#b85c00" strokeWidth="4" />
      <ellipse cx="35" cy="58" rx="9" ry="11" fill="#7cff00" stroke="#000" strokeWidth="3.5" />
      <ellipse cx="65" cy="58" rx="9" ry="11" fill="#7cff00" stroke="#000" strokeWidth="3.5" />
      <rect x="33" y="50" width="4" height="16" rx="2" fill="#000" />
      <rect x="63" y="50" width="4" height="16" rx="2" fill="#000" />
      <path d="M45 72 L55 72 L50 78 Z" fill="#ff2ea6" stroke="#000" strokeWidth="2.5" />
      <path d="M50 78 Q44 86 38 82 M50 78 Q56 86 62 82" fill="none" stroke="#000" strokeWidth="3" />
      <path
        d="M6 66 L28 70 M6 78 L28 76 M94 66 L72 70 M94 78 L72 76"
        stroke="#000"
        strokeWidth="2.5"
      />
    </svg>
  )
}
