import "@fontsource/silkscreen/400.css"
import "@fontsource/silkscreen/700.css"
import "@fontsource/dejavu-sans/400.css"
import "@fontsource/dejavu-sans/700.css"
import { motion, useReducedMotion } from "motion/react"
import { asArray, asNumber, asObject, MiniGrid, type MiniTone } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import { LIVES, multiplier, SLOTS, type PopAction, type PopState } from "./model.ts"
import { PopView } from "./PopView.tsx"
import styles from "./ui.module.css"

const EASE = [0.19, 1, 0.22, 1] as const

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.title}>
      <div className={styles.titleStack} aria-hidden>
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className={styles.titleWin}
            data-n={i}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 10 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.22, ease: EASE, delay: 0.08 * i }}
          >
            <span className={styles.titleBar}>
              <span>{["FREE!!", "WINNER", "ALERT"][i]}</span>
              <span className={styles.titleX}>x</span>
            </span>
          </motion.span>
        ))}
      </div>
      <h2 className={styles.logo}>{title}</h2>
      <div className={styles.dialog}>
        <h3 className={styles.dialogBar}>How to play</h3>
        <p className={styles.rules}>
          {howToPlay}
          {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
        </p>
        <p className={styles.rules}>Leave one alone and it pops into TWO more.</p>
        <button type="button" className={styles.okButton} onClick={start}>
          CLICK TO PLAY!
        </button>
      </div>
      <p className={styles.credit}>(c) 2006 Clickwerks Interactive. Not a real virus!</p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<PopState>) {
  const seconds = Math.ceil(timeLeftMs / 1000)
  const low = timeLeftMs / durationMs < 0.25
  const mult = multiplier(state.streak)
  return (
    <div className={styles.hud}>
      <span className={styles.start}>
        <span className={styles.flag} aria-hidden />
        <span className={styles.scoreLabel}>SCORE</span>
        <span className={styles.score} data-testid="score">
          {score}
        </span>
      </span>
      <span className={styles.task} data-hot={mult > 1 || undefined}>
        STREAK x{mult}
      </span>
      <span className={styles.tray}>
        <span className="visually-hidden">{state.lives} RAM sticks left</span>
        <span className={styles.ram} aria-hidden="true">
          {Array.from({ length: LIVES }, (_, i) => (
            <span key={i} className={styles.stick} data-gone={i >= state.lives || undefined} />
          ))}
        </span>
        <time className={styles.clock} data-low={low || undefined} dateTime={`PT${seconds}S`}>
          0:{String(seconds).padStart(2, "0")}
        </time>
      </span>
    </div>
  )
}

function Over({ state, score, finished, again }: OverProps<PopState>) {
  const reduce = useReducedMotion()
  if (finished) {
    return (
      <div className={styles.bsod}>
        <h2 className={styles.bsodTag}>Windoze</h2>
        <p className={styles.bsodText}>
          A fatal exception 0E has occurred at 0028:C0011E36. Your PC ran out of RAM because of too
          many pop-ups.
        </p>
        <p className={styles.bsodText}>
          Score before crash:{" "}
          <span className={styles.bsodScore} data-testid="final-score">
            {score}
          </span>
          <br />
          Pop-ups blocked: {state.blocked}
        </p>
        <button type="button" className={styles.bsodButton} onClick={again}>
          Click here to PLAY AGAIN _
        </button>
      </div>
    )
  }
  return (
    <div className={styles.over}>
      <motion.div
        className={styles.dialog}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.22, ease: EASE }}
      >
        <h2 className={styles.dialogBar}>Pop-Up Panic! - Scan complete</h2>
        <p className={styles.rules}>
          Time's up! Your desktop survived. You blocked {state.blocked} pop-ups.
        </p>
        <p className={styles.finalLabel}>Your score</p>
        <p className={styles.final} data-testid="final-score">
          {score}
        </p>
        <button type="button" className={styles.okButton} onClick={again}>
          PLAY AGAIN
        </button>
      </motion.div>
    </div>
  )
}

function Countdown({ count }: { readonly count: number }) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.boot}>
      <motion.div
        key={count}
        className={styles.dialog}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: EASE }}
      >
        <div className={styles.dialogBar}>Connecting to the Internet...</div>
        <p className={styles.rules}>Pop-ups incoming in</p>
        <p className={styles.final}>{count}</p>
        <span className={styles.bootBar} aria-hidden>
          {Array.from({ length: 3 }, (_, i) => (
            <span key={i} className={styles.bootBlock} data-on={i < 4 - count || undefined} />
          ))}
        </span>
      </motion.div>
    </div>
  )
}

const MINI_TONE: Record<string, MiniTone> = { ad: "on", bonus: "gold", fake: "bad" }
const MINI_LABEL: Record<string, string> = { ad: "x", bonus: "$", fake: "!" }

export default defineGameUi<PopState, PopAction>({
  View: PopView,
  status: (s) => `STREAK x${multiplier(s.streak)}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Countdown,
  Thumb: () => (
    <div className={styles.thumb} aria-hidden>
      <span className={styles.thumbWin} data-n="0">
        <span className={styles.thumbBar} />
      </span>
      <span className={styles.thumbWin} data-n="1">
        <span className={styles.thumbBar} />
      </span>
      <span className={styles.thumbWin} data-n="2">
        <span className={styles.thumbBar} />
        <span className={styles.thumbText}>POP-UP PANIC!</span>
      </span>
    </div>
  ),
  Mini: ({ view }) => {
    const bySlot = new Map<number, string>()
    for (const p of asArray(asObject(view)["popups"])) {
      const o = asObject(p)
      bySlot.set(asNumber(o["slot"], -1), String(o["kind"]))
    }
    return (
      <MiniGrid
        columns={3}
        cells={Array.from({ length: SLOTS }, (_, i) => {
          const kind = bySlot.get(i)
          return kind
            ? { label: MINI_LABEL[kind] ?? "?", tone: MINI_TONE[kind] ?? "on" }
            : { label: ".", tone: "empty" }
        })}
      />
    )
  },
})
