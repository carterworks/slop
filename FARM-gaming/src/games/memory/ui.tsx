import "@fontsource/dejavu-sans/400.css"
import "@fontsource/dejavu-sans/700.css"
import "@fontsource/pt-sans/700.css"
import { motion, useReducedMotion } from "motion/react"
import { asArray, asObject, MiniGrid } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import { Gadget } from "./art.tsx"
import { MemoryView } from "./MemoryView.tsx"
import { CARDS, type MemoryAction, type MemoryState, type Symbol } from "./model.ts"
import styles from "./ui.module.css"

const EASE = [0.19, 1, 0.22, 1] as const
const HERO: readonly Symbol[] = ["camera", "phone", "cd"]

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  return (
    <div className={styles.title}>
      <div className={styles.hero} aria-hidden>
        {HERO.map((s, i) => (
          <span key={s} className={styles.heroCard} data-slot={i}>
            <Gadget symbol={s} />
          </span>
        ))}
      </div>
      <h2 className={styles.titleText} data-text={title}>
        {title}
      </h2>
      <p className={styles.hint}>
        {howToPlay}
        {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
      </p>
      <button type="button" className={styles.pill} onClick={start}>
        Click to Play
      </button>
      <p className={styles.maker}>
        <b>gleam</b>soft casual games &copy; 2006
      </p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<MemoryState>) {
  const fraction = timeLeftMs / durationMs
  const seconds = Math.ceil(timeLeftMs / 1000)
  const pairs = state.cards.filter((c) => c.matched).length / 2
  return (
    <div className={styles.hud}>
      <div className={styles.stat}>
        <span className={styles.statLabel}>Score</span>
        <span className={styles.statValue} data-testid="score">
          {score}
        </span>
      </div>
      <div className={styles.clock}>
        <progress
          className={styles.track}
          data-low={fraction < 0.25 || undefined}
          aria-label="Time left"
          value={fraction}
        />
        <span className={styles.seconds}>{seconds}s</span>
      </div>
      <div className={styles.stat}>
        <span className={styles.statLabel}>Board {state.board}</span>
        <span className={styles.pairs}>{pairs}/8 pairs</span>
      </div>
    </div>
  )
}

function Over({ score, again }: OverProps) {
  const reduce = useReducedMotion() ?? false
  return (
    <div className={styles.over}>
      <motion.div
        className={styles.panel}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.28, ease: EASE }}
      >
        <h2 className={styles.overTitle}>Time&rsquo;s Up!</h2>
        <p className={styles.overLabel}>Final score</p>
        <p className={styles.finalScore} data-testid="final-score">
          {score}
        </p>
        <button type="button" className={styles.pill} onClick={again}>
          Play Again
        </button>
      </motion.div>
    </div>
  )
}

export default defineGameUi<MemoryState, MemoryAction>({
  View: MemoryView,
  status: (s) => `BOARD ${s.board}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Thumb: () => (
    <div className={styles.thumb}>
      <span className={styles.thumbCards}>
        <span>
          <Gadget symbol="camera" />
        </span>
        <span data-back />
        <span>
          <Gadget symbol="phone" />
        </span>
      </span>
    </div>
  ),
  Mini: ({ view }) => {
    const cards = asArray(asObject(view)["cards"])
    return (
      <MiniGrid
        columns={4}
        cells={Array.from({ length: CARDS }, (_, i) => {
          const c = String(cards[i] ?? "hidden")
          if (c === "hidden") return { label: "#", tone: "empty" }
          if (c === "matched") return { label: "", tone: "faded" }
          return { label: c.slice(0, 2).toUpperCase(), tone: "on" }
        })}
      />
    )
  },
})
