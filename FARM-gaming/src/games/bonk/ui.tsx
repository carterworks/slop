import "@fontsource/anton/400.css"
import "@fontsource/comic-neue/700.css"
import { motion, useReducedMotion } from "motion/react"
import { asArray, asNumber, asObject, MiniGrid, type MiniTone } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import { BonkView, Cat, Gopher, Mallet } from "./BonkView.tsx"
import { HOLES, type BonkAction, type BonkState } from "./model.ts"
import styles from "./ui.module.css"

const TONE: Record<string, MiniTone> = { gopher: "on", golden: "gold", cat: "bad" }
const LABEL: Record<string, string> = { gopher: "G", golden: "$", cat: "C" }
const SNAP = [0.2, 0.9, 0.3, 1] as const

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.title}>
      <h2 className={styles.logo}>
        <span className={styles.logoTop}>{title.split("-")[0]}</span>
        <span className={styles.logoBottom}>{title.split("-").slice(1).join("-")}!</span>
      </h2>
      <div className={styles.titleArt} aria-hidden>
        <span className={styles.titleHoleBack} />
        <span className={styles.titlePit}>
          <motion.span
            className={styles.titleGopher}
            initial={reduce ? { opacity: 0 } : { y: "75%" }}
            animate={reduce ? { opacity: 1 } : { y: "0%" }}
            transition={{ duration: 0.28, ease: SNAP, delay: 0.15 }}
          >
            <Gopher golden={false} />
          </motion.span>
        </span>
        <span className={styles.titleHoleFront} />
        <span className={styles.titleMallet}>
          <Mallet />
        </span>
      </div>
      <p className={styles.howTo}>
        {howToPlay}
        {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
      </p>
      <button type="button" className={styles.plank} onClick={start}>
        CLICK TO PLAY!
      </button>
      <p className={styles.studio}>(c) 2006 Big Mallet Games for BuxBonanza</p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<BonkState>) {
  const reduce = useReducedMotion()
  const fraction = timeLeftMs / durationMs
  const seconds = Math.ceil(timeLeftMs / 1000)
  return (
    <div className={styles.hud}>
      <div className={styles.sign}>
        <span className={styles.signLabel}>SCORE</span>
        <motion.span
          key={score}
          className={styles.signValue}
          data-testid="score"
          initial={reduce ? { opacity: 0.4 } : { scale: 1.35 }}
          animate={reduce ? { opacity: 1 } : { scale: 1 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          {score}
        </motion.span>
      </div>
      <div className={styles.trench}>
        <progress
          className={styles.dirt}
          data-low={fraction < 0.25 || undefined}
          aria-label="Time left"
          value={fraction}
        />
        <span className={styles.seconds}>{seconds}s</span>
      </div>
      <div className={styles.sign} data-combo={state.combo >= 3 || undefined}>
        <span className={styles.signLabel}>COMBO</span>
        <span className={styles.signValue}>x{state.combo}</span>
      </div>
    </div>
  )
}

const RANKS = [
  [600, "GOPHER GOD"],
  [420, "BONK MASTER"],
  [250, "MALLET PRO"],
  [100, "ROOKIE"],
  [0, "GOPHER FOOD"],
] as const

function Over({ score, again }: OverProps) {
  const reduce = useReducedMotion()
  const rank = RANKS.find(([min]) => score >= min)?.[1] ?? "GOPHER FOOD"
  return (
    <div className={styles.over}>
      <h2 className={styles.overTitle}>TIME'S UP!</h2>
      <div className={styles.board}>
        <span className={styles.boardLabel}>gophers bonked for</span>
        <span className={styles.boardScore} data-testid="final-score">
          {score}
        </span>
        <span className={styles.boardLabel}>points</span>
        <motion.span
          className={styles.stamp}
          initial={reduce ? { opacity: 0, rotate: -8 } : { scale: 1.8, rotate: -2, opacity: 0 }}
          animate={reduce ? { opacity: 0.9, rotate: -8 } : { scale: 1, rotate: -8, opacity: 0.9 }}
          transition={{ duration: 0.22, ease: "easeOut", delay: 0.35 }}
        >
          {rank}
        </motion.span>
      </div>
      <button type="button" className={styles.plank} onClick={again}>
        PLAY AGAIN
      </button>
    </div>
  )
}

export default defineGameUi<BonkState, BonkAction>({
  View: BonkView,
  status: (s) => `COMBO x${s.combo}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Thumb: () => (
    <div className={styles.thumb}>
      <span className={styles.thumbCritter}>
        <Gopher golden={false} />
      </span>
      <span className={`${styles.thumbCritter} ${styles.thumbGolden}`}>
        <Gopher golden />
      </span>
      <span className={styles.thumbCritter}>
        <Cat />
      </span>
    </div>
  ),
  Mini: ({ view }) => {
    const byHole = new Map(
      asArray(asObject(view)["critters"]).map((c) => [
        asNumber(asObject(c)["hole"], -1),
        String(asObject(c)["kind"]),
      ]),
    )
    return (
      <MiniGrid
        columns={3}
        cells={Array.from({ length: HOLES }, (_, i) => {
          const kind = byHole.get(i)
          return kind
            ? { label: LABEL[kind] ?? "?", tone: TONE[kind] ?? "on" }
            : { label: ".", tone: "empty" }
        })}
      />
    )
  },
})
