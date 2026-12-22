import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { JSX } from "react"
import { press, useGameKeys } from "../input.ts"
import { NEXT_QUESTION_MS, type MathAction, type MathState } from "./model.ts"
import styles from "./MathView.module.css"

const GLYPH = { "+": "+", "-": "−", x: "×" } as const
const LETTERS = ["A", "B", "C", "D"] as const

export function MathView(props: { state: MathState; act: (a: MathAction) => void }): JSX.Element {
  const { state, act } = props
  const { problem } = state
  const reduce = useReducedMotion()
  useGameKeys((e) => {
    const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code)
    if (!m?.[1]) return false
    act({ pick: Number(m[1]) - 1 })
    return true
  })

  const loading = state.t < problem.shownAt
  // The verdict covers the board only during the pause, so it never hides a live question.
  const fresh = loading ? state.lastAnswer : null

  return (
    <div className={styles.stage}>
      <span className={`${styles.curtain} ${styles.curtainLeft}`} aria-hidden />
      <span className={`${styles.curtain} ${styles.curtainRight}`} aria-hidden />
      <div className={styles.monitor} data-flash={fresh ? String(fresh.correct) : undefined}>
        <span className={styles.bulbs} aria-hidden />
        <div className={styles.screen}>
          <motion.p
            key={`q${problem.shownAt}`}
            className={styles.question}
            data-question={`${problem.a} ${problem.op} ${problem.b}`}
            aria-live="polite"
            initial={reduce ? { opacity: 0 } : { opacity: 0, rotateX: -70 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, rotateX: 0 }}
            transition={{ duration: 0.2, ease: "easeOut", delay: NEXT_QUESTION_MS / 1000 }}
          >
            {problem.a} {GLYPH[problem.op]} {problem.b} <span className={styles.equals}>= ?</span>
          </motion.p>
        </div>
        <AnimatePresence>
          {fresh ? (
            <Verdict key={`f${fresh.at}`} correct={fresh.correct} reduce={reduce ?? false} />
          ) : null}
        </AnimatePresence>
      </div>
      <div className={styles.answers} data-loading={loading || undefined}>
        {problem.choices.map((choice, i) => (
          <button
            key={i}
            type="button"
            className={styles.podium}
            data-slot={i}
            aria-label={String(choice)}
            {...press(() => act({ pick: i }))}
          >
            <span className={styles.letter} aria-hidden>
              {LETTERS[i]}
            </span>
            <span className={styles.choice} aria-hidden>
              {choice}
            </span>
            <span className={styles.key} aria-hidden>
              {i + 1}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Verdict({ correct, reduce }: { correct: boolean; reduce: boolean }) {
  return (
    <motion.output
      className={styles.verdict}
      data-correct={correct}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: "-30%", scale: 1.15 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: "0%", scale: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.12 } }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    >
      <motion.span
        className={styles.sound}
        aria-hidden
        initial={reduce ? false : { rotate: correct ? -25 : 0, x: 0 }}
        animate={
          reduce
            ? {}
            : correct
              ? { rotate: [-25, 18, -10, 0] }
              : { x: ["0%", "-8%", "8%", "-5%", "0%"] }
        }
        transition={{ duration: 0.3, ease: "easeOut" }}
      >
        {correct ? <Bell /> : <Buzzer />}
        <span className={styles.soundWord}>{correct ? "DING!" : "BZZT!"}</span>
      </motion.span>
      <span className={styles.verdictWord}>{correct ? "CORRECT!" : "WRONG!"}</span>
    </motion.output>
  )
}

function Bell() {
  return (
    <svg viewBox="0 0 40 40" className={styles.soundArt}>
      <path d="M6 6 L2 2 M34 6 L38 2 M4 18 H0 M36 18 H40" stroke="#fff" strokeWidth="2.5" />
      <path
        d="M20 5 C11 5 10 14 10 22 L6 29 H34 L30 22 C30 14 29 5 20 5 Z"
        fill="#ffd23a"
        stroke="#3a2600"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path d="M14 12 C15 9 17 8 19 8" stroke="#fff6c8" strokeWidth="2.5" fill="none" />
      <circle cx="20" cy="33" r="4" fill="#ffd23a" stroke="#3a2600" strokeWidth="2.5" />
    </svg>
  )
}

function Buzzer() {
  return (
    <svg viewBox="0 0 40 40" className={styles.soundArt}>
      <path
        d="M6 8 L12 14 M34 8 L28 14 M3 22 H9 M37 22 H31"
        stroke="#fff"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M12 18 L28 34 M28 18 L12 34" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
      <path
        d="M12 18 L28 34 M28 18 L12 34"
        stroke="#d40d1e"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  )
}
