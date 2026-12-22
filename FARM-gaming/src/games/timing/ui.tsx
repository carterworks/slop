import "@fontsource/anton/400.css"
import "@fontsource/vt323/400.css"
import { motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"
import { asNumber, asObject, MiniTrack } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import type { TimingAction, TimingState } from "./model.ts"
import { MiniGauge, Rivet, Tube } from "./parts.tsx"
import { TimingView } from "./TimingView.tsx"
import styles from "./ui.module.css"

const EASE = [0.19, 1, 0.22, 1] as const
const WARMUP_MS = 900

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  const reduce = useReducedMotion() ?? false
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setReady(true), reduce ? 0 : WARMUP_MS)
    return () => clearTimeout(t)
  }, [reduce])
  return (
    <div className={styles.title}>
      <Rivet className={styles.rivetTl} />
      <Rivet className={styles.rivetTr} />
      <Rivet className={styles.rivetBl} />
      <Rivet className={styles.rivetBr} />
      <div className={styles.marquee}>
        <h2 className={styles.titleText}>{title}</h2>
        <p className={styles.tagline}>The Atomic-Age Reflex Tester</p>
      </div>
      <div className={styles.warmup} aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <motion.span
            key={i}
            initial={{ opacity: 0.25 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2, delay: reduce ? 0 : 0.1 + i * 0.14, ease: "easeOut" }}
          >
            <Tube on />
          </motion.span>
        ))}
      </div>
      <p className={styles.lamp} data-ready={ready}>
        {ready ? "READY" : "WARMING UP..."}
      </p>
      <p className={styles.plate}>
        {howToPlay}
        {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
      </p>
      <button type="button" className={styles.power} onClick={start}>
        <span className={styles.powerIcon} aria-hidden />
        CLICK TO PLAY
      </button>
      <p className={styles.maker}>(c) 2006 Ampere &amp; Sons Amusement Works</p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<TimingState>) {
  const fraction = timeLeftMs / durationMs
  const seconds = Math.ceil(timeLeftMs / 1000)
  return (
    <div className={styles.hud}>
      <div className={styles.counter}>
        <span className={styles.hudLabel}>SCORE</span>
        <span className={styles.digits} data-testid="score">
          {String(score).padStart(5, "0")}
        </span>
      </div>
      <div className={styles.timeGauge}>
        <MiniGauge value={fraction} danger={fraction < 0.25} />
        <span className={styles.timeText}>
          <span className={styles.hudLabel}>TIME</span>
          <time className={styles.seconds} data-low={fraction < 0.25} dateTime={`PT${seconds}S`}>
            {seconds}s
          </time>
        </span>
      </div>
      <div className={styles.roundPlate}>
        <span className={styles.hudLabel}>ROUND</span>
        <span className={styles.roundNum}>{state.round + 1}</span>
      </div>
    </div>
  )
}

function Over({ score, finished, again }: OverProps) {
  const reduce = useReducedMotion() ?? false
  const lines = ["** STOP-O-MATIC 3000 **", finished ? "ALL TUBES BLOWN" : "SHIFT COMPLETE"]
  return (
    <div className={styles.over}>
      <div className={styles.slot} aria-hidden />
      <motion.div
        className={styles.tape}
        initial={reduce ? { opacity: 0 } : { y: "-100%" }}
        animate={reduce ? { opacity: 1 } : { y: 0 }}
        transition={{ duration: 0.3, ease: EASE }}
      >
        <h2 className={styles.tapeHead}>{finished ? "GAME OVER" : "TIME'S UP!"}</h2>
        {lines.map((l) => (
          <p key={l} className={styles.tapeLine}>
            {l}
          </p>
        ))}
        <p className={styles.tapeLine} aria-hidden="true">
          - - - - - - - - - - -
        </p>
        <p className={styles.tapeLine}>YOUR READING</p>
        <p className={styles.tapeScore} data-testid="final-score">
          {score}
        </p>
        <p className={styles.tapeLine}>THANK YOU FOR PLAYING</p>
        <button type="button" className={styles.again} onClick={again}>
          PLAY AGAIN
        </button>
      </motion.div>
    </div>
  )
}

export default defineGameUi<TimingState, TimingAction>({
  View: TimingView,
  status: (s) => `ROUND ${s.round + 1}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Thumb: () => (
    <div className={styles.thumb}>
      <svg viewBox="0 0 160 90" className={styles.thumbArt} aria-hidden>
        <path d="M20 78 A60 60 0 0 1 140 78 Z" fill="#c9d0d4" stroke="#1d2a2c" strokeWidth="3" />
        <path d="M28 78 A52 52 0 0 1 132 78 Z" fill="#f3ead0" />
        <path d="M95 33 A46 46 0 0 1 114 52" fill="none" stroke="#3fae49" strokeWidth="9" />
        <path d="M80 78 L106 40" stroke="#d7261e" strokeWidth="4" strokeLinecap="round" />
        <circle cx="80" cy="78" r="7" fill="#8d979c" stroke="#1d2a2c" strokeWidth="2" />
      </svg>
      <span className={styles.thumbButton} />
    </div>
  ),
  Mini: ({ view }) => {
    const v = asObject(view)
    const zone = asObject(v["zone"])
    return (
      <MiniTrack
        zone={[asNumber(zone["start"]), asNumber(zone["end"])]}
        marker={asNumber(v["needle"])}
      />
    )
  },
})
