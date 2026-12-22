import "@fontsource/gelasio/700.css"
import "@fontsource/gelasio/700-italic.css"
import "@fontsource/vt323/400.css"
import { motion, useReducedMotion } from "motion/react"
import { asNumber, asObject, MiniText } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import { MathView } from "./MathView.tsx"
import type { MathAction, MathState } from "./model.ts"
import styles from "./ui.module.css"

const GLYPH: Record<string, string> = { "+": "+", "-": "-", x: "x" }
const STRIKES = 5

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  const reduce = useReducedMotion()
  const [first, ...rest] = title.split(" ")
  return (
    <div className={styles.title}>
      <span className={styles.rays} aria-hidden />
      <motion.h2
        className={styles.logo}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.28, ease: "easeOut" }}
      >
        <span className={styles.logoSmall}>{first}</span>
        <span className={styles.logoBig}>{rest.join(" ")}</span>
      </motion.h2>
      <p className={styles.tagline}>The quiz show where YOUR brain makes the money!</p>
      <p className={styles.rules}>
        {howToPlay}
        {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
      </p>
      <button type="button" className={styles.bigButton} onClick={start}>
        CLICK TO PLAY!
      </button>
      <p className={styles.credit}>(c) 2006 KnowledgeQuest Interactive. Ages 8 and up.</p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<MathState>) {
  const seconds = Math.ceil(timeLeftMs / 1000)
  const strikesLeft = Math.max(0, STRIKES - state.wrong)
  const low = timeLeftMs / durationMs < 0.25
  return (
    <div className={styles.hud}>
      <div className={styles.cell}>
        <span className={styles.label}>BANK</span>
        <span className={styles.digits} data-testid="score">
          {score}
        </span>
      </div>
      <div className={styles.cell}>
        <span className={styles.label}>CLOCK</span>
        <time className={styles.digits} data-low={low || undefined} dateTime={`PT${seconds}S`}>
          {String(seconds).padStart(2, "0")}
        </time>
      </div>
      <div className={styles.cell}>
        <span className={styles.label}>STREAK</span>
        <span className={styles.digits}>x{state.streak}</span>
      </div>
      <div className={styles.cell}>
        <span className={styles.label}>STRIKES</span>
        <span className="visually-hidden">{strikesLeft} strikes left</span>
        <span className={styles.strikes} aria-hidden="true">
          {Array.from({ length: STRIKES }, (_, i) => (
            <span key={i} className={styles.strike} data-used={i >= strikesLeft || undefined} />
          ))}
        </span>
      </div>
    </div>
  )
}

function Over({ score, finished, again }: OverProps) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.over}>
      <span className={styles.rays} aria-hidden />
      <h2 className={styles.overTitle}>{finished ? "You're OUT, contestant!" : "That's TIME!"}</h2>
      <p className={styles.overLine}>Tonight you're taking home</p>
      <motion.p
        className={styles.check}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
        transition={{ duration: 0.26, ease: "easeOut", delay: 0.2 }}
      >
        <span className={styles.checkPay}>PAY TO THE ORDER OF: YOU</span>
        <span className={styles.checkAmount} data-testid="final-score">
          {score}
        </span>
        <span className={styles.checkPay}>BRAIN POINTS</span>
      </motion.p>
      <button type="button" className={styles.bigButton} onClick={again}>
        PLAY AGAIN
      </button>
    </div>
  )
}

export default defineGameUi<MathState, MathAction>({
  View: MathView,
  status: (s) => `STREAK x${s.streak}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Thumb: () => (
    <div className={styles.thumb}>
      <span className={styles.thumbSum}>7 &times; 8 = ?</span>
    </div>
  ),
  Mini: ({ view }) => {
    const v = asObject(view)
    const q = asObject(v["question"])
    return (
      <MiniText
        text={`${asNumber(q["a"])} ${GLYPH[String(q["op"])] ?? "?"} ${asNumber(q["b"])} = ?`}
        dim={`streak ${asNumber(v["streak"])}`}
      />
    )
  },
})
