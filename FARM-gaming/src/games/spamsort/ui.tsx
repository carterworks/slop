import "@fontsource/anton/400.css"
import "@fontsource/pt-sans/400.css"
import "@fontsource/pt-sans/700.css"
import { motion, useReducedMotion } from "motion/react"
import { asArray, asObject, MiniText } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import { STREAK_CAP, type SpamAction, type SpamState } from "./model.ts"
import { EnvelopeBody, Shredder, SpamView, Tray } from "./SpamView.tsx"
import styles from "./ui.module.css"

const EASE = [0.22, 1, 0.36, 1] as const

const SAMPLE = {
  name: "Mom",
  from: "lindasue1957@omnivore.ws",
  subject: "hi sweetie click this link",
}

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.title}>
      <div className={styles.sign}>
        <span className={styles.signSmall}>Mailroom 3B presents</span>
        <h2 className={styles.logo}>{title}</h2>
      </div>
      <motion.div
        className={styles.sample}
        aria-hidden
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: -16, rotate: -3 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, rotate: -3 }}
        transition={{ duration: 0.28, ease: EASE, delay: 0.1 }}
      >
        <EnvelopeBody mail={SAMPLE} />
        <span className={styles.sampleStamp}>FAKE!</span>
      </motion.div>
      <p className={styles.rules}>
        {howToPlay}
        {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
      </p>
      <button type="button" className={styles.clockIn} onClick={start}>
        CLOCK IN AND PLAY
      </button>
      <p className={styles.credit}>
        (c) 2006 Postmark Pixel Co. Not affiliated with any post office.
      </p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<SpamState>) {
  const seconds = Math.ceil(timeLeftMs / 1000)
  const low = timeLeftMs / durationMs < 0.25
  return (
    <div className={styles.hud}>
      <span className={styles.counter}>
        <span className={styles.hudLabel}>Points</span>
        <span className={styles.digits} data-testid="score">
          {String(score).padStart(4, "0")}
        </span>
      </span>
      <span className={styles.streak} data-hot={state.streak >= 5 || undefined}>
        Streak {Math.min(state.streak, STREAK_CAP)}
        {state.streak >= STREAK_CAP ? " MAX" : ""}
      </span>
      <span className={styles.shift} data-low={low || undefined}>
        <span className={styles.hudLabel}>Shift</span>
        <time className={styles.digits} dateTime={`PT${seconds}S`}>
          0:{String(seconds).padStart(2, "0")}
        </time>
      </span>
    </div>
  )
}

function Over({ state, score, again }: OverProps<SpamState>) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.over}>
      <motion.div
        className={styles.slip}
        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, rotate: 1 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, rotate: 1 }}
        transition={{ duration: 0.26, ease: EASE }}
      >
        <h2 className={styles.slipHead}>End of shift report</h2>
        <dl className={styles.slipRows}>
          <dt>Sorted right</dt>
          <dd>{state.sorted}</dd>
          <dt>Sorted wrong</dt>
          <dd>{state.wrong}</dd>
          <dt>Hit the floor</dt>
          <dd>{state.missed}</dd>
        </dl>
        <p className={styles.slipTotal}>
          Points{" "}
          <span className={styles.finalScore} data-testid="final-score">
            {score}
          </span>
        </p>
        <button type="button" className={styles.clockIn} onClick={again}>
          PLAY AGAIN
        </button>
      </motion.div>
    </div>
  )
}

function Countdown({ count }: { readonly count: number }) {
  const reduce = useReducedMotion()
  return (
    <div className={styles.countdown}>
      <p className={styles.countLabel}>Belt starting in</p>
      <motion.span
        key={count}
        className={styles.count}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.4 }}
        animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: EASE }}
      >
        {count}
      </motion.span>
    </div>
  )
}

export default defineGameUi<SpamState, SpamAction>({
  View: SpamView,
  status: (s) => `STREAK ${Math.min(s.streak, STREAK_CAP)}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Countdown,
  Thumb: () => (
    <div className={styles.thumb} aria-hidden>
      <span className={styles.thumbBelt}>
        <span className={styles.thumbMail} data-n="0" />
        <span className={styles.thumbMail} data-n="1" />
      </span>
      <span className={styles.thumbBins}>
        <span className={styles.thumbBin} data-bin="inbox">
          <Tray />
        </span>
        <span className={styles.thumbWord}>SPAM SORTER</span>
        <span className={styles.thumbBin} data-bin="spam">
          <Shredder />
        </span>
      </span>
    </div>
  ),
  Mini: ({ view }) => {
    const v = asObject(view)
    const front = asObject(asArray(v["mails"])[0])
    const from = typeof front["from"] === "string" ? front["from"] : ""
    const subject = typeof front["subject"] === "string" ? front["subject"] : ""
    return (
      <MiniText
        text={from ? subject.slice(0, 28) : "(belt empty)"}
        {...(from ? { dim: `<${from}>` } : {})}
      />
    )
  },
})
