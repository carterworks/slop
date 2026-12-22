import { motion, useReducedMotion } from "motion/react"
import { useState, type JSX } from "react"
import { press, useGameKeys } from "../input.ts"
import { CARDS, type Card, type MemoryAction, type MemoryState, type Peek } from "./model.ts"
import { Gadget, LABELS, Sparkle } from "./art.tsx"
import styles from "./MemoryView.module.css"

const KEYS = "1234qwerasdfzxcv"
const EASE = [0.19, 1, 0.22, 1] as const
const SPARKLE_MS = 650
const CLEARED_MS = 1500

const faceUp = (peek: Peek, i: number) =>
  peek.kind === "one"
    ? peek.first === i
    : peek.kind === "two"
      ? peek.first === i || peek.second === i
      : false

type Flash = { readonly board: number; readonly at: number; readonly cards: readonly number[] }

export function MemoryView(props: {
  state: MemoryState
  act: (a: MemoryAction) => void
}): JSX.Element {
  const { state, act } = props
  const reduce = useReducedMotion() ?? false
  useGameKeys((e) => {
    const i = KEYS.indexOf(e.key.toLowerCase())
    if (i < 0 || e.key.length !== 1) return false
    act({ flip: i })
    return true
  })

  // Derived from the previous render so feedback runs on game time, not wall time.
  const [prev, setPrev] = useState<{ board: number; cards: readonly Card[] }>({
    board: state.board,
    cards: state.cards,
  })
  const [match, setMatch] = useState<Flash | null>(null)
  const [cleared, setCleared] = useState<Flash | null>(null)
  if (prev.cards !== state.cards) {
    if (state.board > prev.board) {
      setCleared({ board: state.board, at: state.t, cards: [] })
    } else if (state.board === prev.board) {
      const fresh = state.cards.flatMap((c, i) => (c.matched && !prev.cards[i]?.matched ? [i] : []))
      if (fresh.length > 0) setMatch({ board: state.board, at: state.t, cards: fresh })
    }
    setPrev({ board: state.board, cards: state.cards })
  }
  const sparkling =
    match && match.board === state.board && state.t - match.at < SPARKLE_MS ? match : null
  const celebrating = cleared && state.t - cleared.at < CLEARED_MS ? cleared : null

  const miss = state.peek.kind === "two"

  return (
    <div className={styles.table}>
      <div className={styles.grid} key={state.board} data-reduce={reduce}>
        {Array.from({ length: CARDS }, (_, i) => {
          const card = state.cards[i]
          if (!card) return null
          const up = faceUp(state.peek, i)
          const shown = up || card.matched
          const sparkle = sparkling?.cards.includes(i) ? sparkling.at : null
          return (
            <motion.button
              key={i}
              type="button"
              className={styles.card}
              data-up={shown}
              data-matched={card.matched}
              data-miss={miss && up}
              aria-label={
                card.matched
                  ? `Card ${i + 1}, ${LABELS[card.symbol]}, matched`
                  : up
                    ? `Card ${i + 1}, ${LABELS[card.symbol]}`
                    : `Card ${i + 1}, face down`
              }
              aria-disabled={card.matched}
              initial={
                state.board === 1 ? false : reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }
              }
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.24, delay: reduce ? 0 : i * 0.02, ease: EASE }}
              {...press(() => act({ flip: i }))}
            >
              <motion.span
                className={styles.inner}
                initial={false}
                animate={reduce ? { rotateY: 0 } : { rotateY: shown ? 180 : 0 }}
                transition={{ duration: 0.26, ease: EASE }}
                aria-hidden
              >
                <motion.span
                  className={styles.back}
                  initial={false}
                  animate={{ opacity: reduce && shown ? 0 : 1 }}
                  transition={{ duration: 0.15 }}
                >
                  <span className={styles.logo}>G</span>
                </motion.span>
                <motion.span
                  className={styles.front}
                  data-symbol={card.symbol}
                  initial={false}
                  animate={{ opacity: reduce && !shown ? 0 : 1 }}
                  transition={{ duration: 0.15 }}
                >
                  <Gadget symbol={card.symbol} />
                </motion.span>
              </motion.span>
              {sparkle !== null ? <Burst key={sparkle} reduce={reduce} /> : null}
            </motion.button>
          )
        })}
      </div>
      {celebrating ? (
        <motion.output
          key={celebrating.board}
          className={styles.cleared}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.28, ease: EASE }}
        >
          <span className={styles.clearedTitle}>Board Cleared!</span>
          <span className={styles.clearedBonus}>+150 bonus</span>
        </motion.output>
      ) : null}
    </div>
  )
}

const RAYS = [
  [-38, -34],
  [36, -40],
  [44, 18],
  [-42, 26],
  [4, -52],
  [-6, 48],
] as const

function Burst({ reduce }: { reduce: boolean }) {
  return (
    <span className={styles.burst} aria-hidden>
      {RAYS.map(([x, y], n) => (
        <motion.span
          key={n}
          className={styles.spark}
          initial={reduce ? { opacity: 1 } : { opacity: 1, x: 0, y: 0, scale: 0.6 }}
          animate={reduce ? { opacity: 0 } : { opacity: 0, x: `${x}%`, y: `${y}%`, scale: 1 }}
          transition={{ duration: 0.55, ease: EASE }}
        >
          <Sparkle />
        </motion.span>
      ))}
    </span>
  )
}
