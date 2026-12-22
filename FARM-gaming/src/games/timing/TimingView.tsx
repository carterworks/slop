import { motion, useReducedMotion } from "motion/react"
import { useId, type JSX } from "react"
import { press, useGameKeys } from "../input.ts"
import type { Grade, TimingAction, TimingState, Zone } from "./model.ts"
import { Tube } from "./parts.tsx"
import styles from "./TimingView.module.css"

const FEEDBACK_MS = 700
const PRESS_MS = 120
const LIVES = 3
const EASE = [0.19, 1, 0.22, 1] as const

const VERDICT: Record<Grade, string> = {
  perfect: "PERFECT!!",
  good: "GOOD",
  miss: "MISS!",
}

const GHOST: Record<Grade, string> = {
  perfect: "#2f9e3a",
  good: "#3b6fd1",
  miss: "#c81e16",
}

// The bouncing 0..1 needle is drawn on a dial swept from -SWEEP to +SWEEP degrees.
const CX = 120
const CY = 130
const SWEEP = 66
const angle = (n: number) => (n * 2 - 1) * SWEEP
const polar = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)] as const
}
const arc = (from: number, to: number, r: number) => {
  const [x1, y1] = polar(angle(from), r)
  const [x2, y2] = polar(angle(to), r)
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`
}

const SHAKE = [0, -7, 6, -3, 0]

export function TimingView(props: {
  state: TimingState
  act: (a: TimingAction) => void
}): JSX.Element {
  const { state, act } = props
  const reduce = useReducedMotion() ?? false
  useGameKeys((e) => {
    if (e.code !== "Space" && e.code !== "Enter" && e.code !== "NumpadEnter") return false
    act({ stop: true })
    return true
  })

  const last = state.lastStop
  const fresh = last !== null && state.t - last.at < FEEDBACK_MS ? last : null
  const pressed = last !== null && state.t - last.at < PRESS_MS

  return (
    <div className={styles.machine}>
      <motion.div
        key={fresh?.grade === "miss" ? fresh.at : "steady"}
        className={styles.housing}
        initial={false}
        animate={fresh?.grade === "miss" && !reduce ? { x: SHAKE } : { x: 0 }}
        transition={{ duration: 0.26, ease: "easeOut" }}
      >
        <Dial needle={state.needle} zone={state.zone} ghost={fresh} />
        {fresh?.grade === "perfect" ? (
          <motion.span
            key={fresh.at}
            className={styles.flash}
            initial={{ opacity: 0.9 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.5, ease: "easeOut" }}
            aria-hidden
          />
        ) : null}
      </motion.div>
      <div className={styles.controls}>
        <span className="visually-hidden">{state.lives} lives left</span>
        <div className={styles.rack} aria-hidden="true">
          <span className={styles.rackTubes}>
            {Array.from({ length: LIVES }, (_, i) => (
              <Tube key={i} on={i < state.lives} />
            ))}
          </span>
          <span className={styles.rackLabel}>LIVES</span>
        </div>
        <span className={styles.ring}>
          <button
            type="button"
            className={styles.stop}
            data-pressed={pressed}
            aria-keyshortcuts="Space"
            {...press(() => act({ stop: true }))}
          >
            STOP
          </button>
        </span>
        <output className={styles.readout}>
          {fresh ? (
            <motion.span
              key={fresh.at}
              className={styles.verdict}
              data-grade={fresh.grade}
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.3 }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              transition={{ duration: 0.18, ease: EASE }}
            >
              {VERDICT[fresh.grade]}
            </motion.span>
          ) : (
            <span className={styles.prompt}>AIM FOR GREEN</span>
          )}
        </output>
      </div>
    </div>
  )
}

function Dial(props: {
  needle: number
  zone: Zone
  ghost: { needle: number; grade: Grade } | null
}) {
  const id = useId()
  const { zone } = props
  const center = (zone.start + zone.end) / 2
  const half = (zone.end - zone.start) / 2
  const [faceL] = polar(-90, 112)
  const [faceR] = polar(90, 112)
  return (
    <svg className={styles.dial} viewBox="0 0 240 150" aria-hidden>
      <defs>
        <linearGradient id={`${id}chrome`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fbfcfc" />
          <stop offset="0.45" stopColor="#9aa4aa" />
          <stop offset="0.55" stopColor="#dfe4e7" />
          <stop offset="1" stopColor="#6c757b" />
        </linearGradient>
        <radialGradient id={`${id}face`} cx="0.5" cy="0.85" r="0.9">
          <stop offset="0" stopColor="#fbf4dc" />
          <stop offset="1" stopColor="#e2d3a8" />
        </radialGradient>
      </defs>
      <path
        d={`M${faceL - 6} ${CY + 14} V${CY} A118 118 0 0 1 ${faceR + 6} ${CY} V${CY + 14} Z`}
        fill={`url(#${id}chrome)`}
        stroke="#2b3438"
        strokeWidth="2"
      />
      <path
        d={`M${faceL} ${CY + 8} V${CY} A112 112 0 0 1 ${faceR} ${CY} V${CY + 8} Z`}
        fill={`url(#${id}face)`}
        stroke="#5a5240"
        strokeWidth="1"
      />
      <path d={arc(0, 1, 98)} fill="none" stroke="#d9c99a" strokeWidth="14" />
      <path d={arc(zone.start, zone.end, 98)} fill="none" stroke="#3fae49" strokeWidth="14" />
      <path
        d={arc(center - half * 0.3, center + half * 0.3, 98)}
        fill="none"
        stroke="#b6f56a"
        strokeWidth="14"
      />
      {Array.from({ length: 41 }, (_, i) => {
        const major = i % 10 === 0
        const mid = i % 5 === 0
        const [x1, y1] = polar(angle(i / 40), 106)
        const [x2, y2] = polar(angle(i / 40), major ? 90 : mid ? 94 : 98)
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="#2a2418"
            strokeWidth={major ? 2.2 : 1}
          />
        )
      })}
      {[0, 25, 50, 75, 100].map((n) => {
        const [x, y] = polar(angle(n / 100), 78)
        return (
          <text key={n} x={x} y={y + 4} className={styles.dialNum} textAnchor="middle">
            {n}
          </text>
        )
      })}
      <text x={CX} y={CY - 38} className={styles.dialBrand} textAnchor="middle">
        STOP-O-MATIC
      </text>
      <text x={CX} y={CY - 27} className={styles.dialSub} textAnchor="middle">
        REFLEX UNITS
      </text>
      {props.ghost ? (
        <g transform={`rotate(${angle(props.ghost.needle)} ${CX} ${CY})`} opacity="0.55">
          <line
            x1={CX}
            y1={CY}
            x2={CX}
            y2={CY - 102}
            stroke={GHOST[props.ghost.grade]}
            strokeWidth="5"
            strokeLinecap="round"
          />
        </g>
      ) : null}
      <g transform={`rotate(${angle(props.needle)} ${CX} ${CY})`}>
        <path
          d={`M${CX - 3.5} ${CY + 14} L${CX - 1.4} ${CY - 104} L${CX + 1.4} ${CY - 104} L${CX + 3.5} ${CY + 14} Z`}
          fill="#d7261e"
          stroke="#5c0d09"
          strokeWidth="1"
        />
      </g>
      <circle
        cx={CX}
        cy={CY}
        r="10"
        fill={`url(#${id}chrome)`}
        stroke="#2b3438"
        strokeWidth="1.5"
      />
      <circle cx={CX} cy={CY} r="3" fill="#2b3438" />
    </svg>
  )
}
