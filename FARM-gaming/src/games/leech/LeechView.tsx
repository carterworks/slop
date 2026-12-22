import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { JSX } from "react"
import { press, useGameKeys } from "../input.ts"
import { Disc, FileIcon, KIND_COLOR, type Ghost } from "./art.tsx"
import {
  BURN_MS,
  DISC_UNITS,
  DRIVES,
  MB_PER_UNIT,
  QUEUE_MAX,
  UNITS,
  units,
  type Flash,
  type LeechAction,
  type LeechState,
} from "./model.ts"
import styles from "./LeechView.module.css"

const FLASH_MS = 900
const OUT = [0.19, 1, 0.22, 1] as const

const FLASH_TEXT: Record<Flash["kind"], string> = {
  drop: "",
  full: "PERFECT BURN!",
  burn: "BURNED",
  virus: "VIRUS!!",
  zap: "ZAPPED",
  trash: "DELETED",
  timeout: "TIMED OUT",
  nofit: "WON'T FIT",
  busy: "BUSY",
}

const mb = (u: number) => `${u * MB_PER_UNIT}MB`

function ghostFor(state: LeechState, i: number): Ghost | undefined {
  const file = state.queue[0]
  const disc = state.discs[i]
  if (!file || !disc || disc.burnLeft > 0 || file.kind === "virus") return undefined
  const u = units(disc) + UNITS[file.kind]
  return { kind: file.kind, tone: u === DISC_UNITS ? "perfect" : u < DISC_UNITS ? "fits" : "no" }
}

function Pop({ flash, reduce }: { flash: Flash; reduce: boolean | null }) {
  const text = FLASH_TEXT[flash.kind]
  if (!text) return null
  const tone = flash.points > 0 ? "good" : flash.points < 0 ? "bad" : "meh"
  return (
    <motion.span
      key={flash.id}
      className={styles.pop}
      data-tone={tone}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.9 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: OUT }}
    >
      {text}
      {flash.points !== 0 ? (
        <span className={styles.popPoints}>
          {flash.points > 0 ? "+" : ""}
          {flash.points}
        </span>
      ) : null}
    </motion.span>
  )
}

export function LeechView({
  state,
  act,
}: {
  state: LeechState
  act: (a: LeechAction) => void
}): JSX.Element {
  const reduce = useReducedMotion()
  useGameKeys((e) => {
    const m = /^Digit([1-3])$/.exec(e.code)
    if (m) {
      const i = Number(m[1]) - 1
      act(e.shiftKey ? { burn: i } : { drop: i })
      return true
    }
    if (e.key.toLowerCase() === "x" || e.key === "Delete") {
      act({ trash: true })
      return true
    }
    return false
  })

  const flash = state.last && state.t - state.last.at < FLASH_MS ? state.last : null
  const [next, ...later] = state.queue
  const virus = next?.kind === "virus"

  return (
    <div className={styles.field}>
      <div className={styles.queueRow}>
        <div className={styles.next} data-virus={virus || undefined} aria-live="polite">
          <span className={styles.nextLabel}>Download complete:</span>
          <AnimatePresence mode="popLayout" initial={false}>
            {next ? (
              <motion.span
                key={next.id}
                className={styles.nextFile}
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: 24 }}
                animate={reduce ? { opacity: 1 } : { opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: 16 }}
                transition={{ duration: 0.18, ease: OUT }}
              >
                <FileIcon kind={next.kind} />
                <span className={styles.nextName}>{next.name}</span>
                <span className={styles.nextSize}>{mb(UNITS[next.kind])}</span>
              </motion.span>
            ) : (
              <span className={styles.waiting}>waiting for peers...</span>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {flash && flash.disc === null ? (
              <span className={styles.queuePop}>
                <Pop flash={flash} reduce={reduce} />
              </span>
            ) : null}
          </AnimatePresence>
        </div>
        <button
          type="button"
          className={styles.trash}
          data-hot={virus || undefined}
          aria-label="Trash the next file"
          aria-disabled={!next}
          {...press(() => act({ trash: true }))}
        >
          <svg viewBox="0 0 32 32" aria-hidden className={styles.trashArt}>
            <path d="M6 9 H26 L24 29 H8 Z" fill="#c9d3e8" stroke="#06121f" strokeWidth="2.5" />
            <path d="M4 9 H28 M12 9 V5 H20 V9" fill="none" stroke="#06121f" strokeWidth="2.5" />
            <path d="M12 14 V24 M16 14 V24 M20 14 V24" stroke="#06121f" strokeWidth="2" />
          </svg>
          <span>TRASH</span>
        </button>
      </div>

      <ol className={styles.later} aria-label="Up next">
        {Array.from({ length: QUEUE_MAX - 1 }, (_, i) => {
          const f = later[i]
          return (
            <li
              key={f?.id ?? `empty${i}`}
              className={styles.chip}
              data-empty={!f || undefined}
              data-virus={f?.kind === "virus" || undefined}
              style={f ? { borderColor: KIND_COLOR[f.kind] } : undefined}
            >
              {f ? (
                <>
                  <FileIcon kind={f.kind} />
                  <span>{f.kind === "virus" ? ".exe" : mb(UNITS[f.kind])}</span>
                </>
              ) : (
                <span className={styles.dots}>...</span>
              )}
            </li>
          )
        })}
      </ol>

      <div className={styles.drives}>
        {Array.from({ length: DRIVES }, (_, i) => {
          const d = state.discs[i]
          if (!d) return null
          const u = units(d)
          const burning = d.burnLeft > 0
          const ghost = ghostFor(state, i)
          return (
            <div key={i} className={styles.drive}>
              <button
                type="button"
                className={styles.tray}
                data-burning={burning || undefined}
                data-ghost={ghost?.tone}
                aria-label={
                  burning
                    ? `Drive ${i + 1}, burning`
                    : `Drive ${i + 1}, ${u * MB_PER_UNIT} of ${DISC_UNITS * MB_PER_UNIT} MB. Put the next file here`
                }
                {...press(() => act({ drop: i }))}
              >
                <span className={styles.driveName}>DRIVE {String.fromCharCode(69 + i)}:</span>
                <motion.span
                  key={`${d.files.length}-${burning}`}
                  className={styles.discWrap}
                  initial={reduce ? false : { scale: 0.92 }}
                  animate={{ scale: 1 }}
                  transition={{ duration: 0.18, ease: OUT }}
                >
                  <Disc files={d.files} ghost={ghost} />
                </motion.span>
                <span className={styles.fill}>
                  {burning ? "BURNING" : `${u * MB_PER_UNIT}/${DISC_UNITS * MB_PER_UNIT}`}
                </span>
                {burning ? (
                  <span className={styles.burnBar}>
                    <span
                      className={styles.burnFill}
                      style={{ transform: `scaleX(${1 - d.burnLeft / BURN_MS})` }}
                    />
                  </span>
                ) : null}
                <AnimatePresence>
                  {flash && flash.disc === i ? <Pop flash={flash} reduce={reduce} /> : null}
                </AnimatePresence>
              </button>
              <button
                type="button"
                className={styles.burn}
                aria-label={`Burn drive ${i + 1} now`}
                aria-disabled={burning || u === 0}
                {...press(() => act({ burn: i }))}
              >
                BURN {u > 0 && !burning ? `+${u * 5}` : ""}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
