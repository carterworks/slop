import "@fontsource/dejavu-sans/400.css"
import "@fontsource/dejavu-sans/700.css"
import "@fontsource/silkscreen/400.css"
import "@fontsource/silkscreen/700.css"
import { motion, useReducedMotion } from "motion/react"
import { asArray, asNumber, asObject, MiniGrid, type MiniTone } from "../kit.tsx"
import { defineGameUi, type HudProps, type OverProps, type TitleProps } from "../ui-contract.ts"
import { Disc, FileIcon, Leech } from "./art.tsx"
import { LeechView } from "./LeechView.tsx"
import { DISC_UNITS, MB_PER_UNIT, type LeechAction, type LeechState } from "./model.ts"
import styles from "./ui.module.css"

const OUT = [0.19, 1, 0.22, 1] as const

function Title({ title, howToPlay, keysHint, start }: TitleProps) {
  const reduce = useReducedMotion()
  const [brand, sub] = title.split(":")
  return (
    <div className={styles.title}>
      <div className={styles.window}>
        <div className={styles.windowBar}>
          <span>{brand}.exe</span>
          <span className={styles.windowButtons} aria-hidden>
            _ □ x
          </span>
        </div>
        <div className={styles.windowBody}>
          <motion.div
            className={styles.mascot}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: -20 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, x: 0 }}
            transition={{ duration: 0.28, ease: OUT, delay: 0.1 }}
          >
            <Leech />
          </motion.div>
          <h2 className={styles.logo}>
            <span className={styles.logoBrand}>{brand}</span>
            <span className={styles.logoSub}>{sub?.trim()}</span>
          </h2>
          <p className={styles.howTo}>
            {howToPlay}
            {keysHint ? <span className={styles.keysHint}> {keysHint}</span> : null}
          </p>
          <button type="button" className={styles.go} onClick={start}>
            CLICK TO PLAY!
          </button>
        </div>
      </div>
      <p className={styles.studio}>(c) 2006 PeerPressure Interactive. 0 seeders, 1 leecher.</p>
    </div>
  )
}

function Hud({ state, score, timeLeftMs, durationMs }: HudProps<LeechState>) {
  const reduce = useReducedMotion()
  const fraction = timeLeftMs / durationMs
  const seconds = Math.ceil(timeLeftMs / 1000)
  return (
    <div className={styles.hud}>
      <div className={styles.readout}>
        <span className={styles.readoutLabel}>SCORE</span>
        <motion.span
          key={score}
          className={styles.readoutValue}
          data-testid="score"
          initial={reduce ? { opacity: 0.5 } : { scale: 1.25 }}
          animate={reduce ? { opacity: 1 } : { scale: 1 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          {score}
        </motion.span>
      </div>
      <div className={styles.clock}>
        <progress
          className={styles.progress}
          data-low={fraction < 0.25 || undefined}
          aria-label="Time left"
          value={fraction}
        />
        <span className={styles.eta}>{seconds}s left</span>
      </div>
      <div className={styles.readout}>
        <span className={styles.readoutLabel}>CDs</span>
        <span className={styles.readoutValue}>{state.fullDiscs}</span>
      </div>
    </div>
  )
}

const RANKS = [
  [1600, "ELITE SEEDER"],
  [1200, "WAREZ KING"],
  [900, "POWER LEECHER"],
  [500, "DIAL-UP DUDE"],
  [0, "N00B"],
] as const

function Over({ state, score, again }: OverProps<LeechState>) {
  const reduce = useReducedMotion()
  const rank = RANKS.find(([min]) => score >= min)?.[1] ?? "N00B"
  return (
    <div className={styles.over}>
      <div className={styles.window}>
        <div className={styles.windowBar}>
          <span>Burn complete</span>
          <span className={styles.windowButtons} aria-hidden>
            x
          </span>
        </div>
        <div className={styles.windowBody}>
          <h2 className={styles.overTitle}>TIME'S UP!</h2>
          <p className={styles.overLabel}>Your stash is worth</p>
          <p className={styles.finalScore} data-testid="final-score">
            {score}
          </p>
          <p className={styles.overLabel}>
            {state.fullDiscs} perfect {state.fullDiscs === 1 ? "CD" : "CDs"} burned
          </p>
          <motion.p
            className={styles.rank}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.15 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            transition={{ duration: 0.22, ease: OUT, delay: 0.3 }}
          >
            User rank: {rank}
          </motion.p>
          <button type="button" className={styles.go} onClick={again}>
            PLAY AGAIN
          </button>
        </div>
      </div>
    </div>
  )
}

export default defineGameUi<LeechState, LeechAction>({
  View: LeechView,
  status: (s) => `CDs ${s.fullDiscs}`,
  skin: styles.skin,
  Title,
  Hud,
  Over,
  Thumb: () => (
    <div className={styles.thumb}>
      <span className={styles.thumbDisc}>
        <Disc
          files={[
            { id: 1, kind: "iso", name: "" },
            { id: 2, kind: "zip", name: "" },
          ]}
        />
      </span>
      <span className={styles.thumbFiles}>
        <FileIcon kind="mp3" />
        <FileIcon kind="avi" />
        <FileIcon kind="virus" />
      </span>
      <span className={styles.thumbLogo}>LeechLord</span>
    </div>
  ),
  Mini: ({ view }) => {
    const v = asObject(view)
    const discs = asArray(v["discs"]).map(asObject)
    const files = asArray(v["files"]).map(asObject)
    const cells: { label: string; tone: MiniTone }[] = []
    for (let i = 0; i < 5; i++) {
      const f = files[i]
      if (!f) cells.push({ label: ".", tone: "empty" })
      else if (String(f["name"]).endsWith(".exe")) cells.push({ label: "X", tone: "bad" })
      else cells.push({ label: String(asNumber(f["mb"]) / MB_PER_UNIT), tone: "on" })
    }
    for (const d of discs) {
      const units = asNumber(d["mb"]) / MB_PER_UNIT
      const burning = asNumber(d["msBurning"]) > 0
      cells.push(
        burning
          ? { label: "@", tone: "gold" }
          : { label: `${units}/${DISC_UNITS}`, tone: units > 0 ? "good" : "faded" },
      )
    }
    cells.push({ label: "", tone: "faded" }, { label: "", tone: "faded" })
    return <MiniGrid columns={5} cells={cells} />
  },
})
