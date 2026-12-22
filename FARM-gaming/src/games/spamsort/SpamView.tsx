import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useRef, type JSX, type PointerEvent as ReactPointerEvent } from "react"
import { press, useGameKeys } from "../input.ts"
import { position, type Bin, type Mail, type SpamAction, type SpamState } from "./model.ts"
import styles from "./SpamView.module.css"

const FEEDBACK_MS = 700
const SWIPE_PX = 36

export function SpamView(props: { state: SpamState; act: (a: SpamAction) => void }): JSX.Element {
  const { state, act } = props
  useGameKeys((e) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") act({ sort: "inbox" })
    else if (e.code === "ArrowRight" || e.code === "KeyD") act({ sort: "spam" })
    else return false
    return true
  })

  const swipe = useRef<{ id: number; x: number } | null>(null)
  const onDown = (e: ReactPointerEvent) => {
    swipe.current = { id: e.pointerId, x: e.clientX }
  }
  const onMove = (e: ReactPointerEvent) => {
    const s = swipe.current
    if (!s || s.id !== e.pointerId) return
    const dx = e.clientX - s.x
    if (Math.abs(dx) < SWIPE_PX) return
    swipe.current = null
    act({ sort: dx < 0 ? "inbox" : "spam" })
  }
  const onUp = () => {
    swipe.current = null
  }

  const sort = state.lastSort && state.t - state.lastSort.at < FEEDBACK_MS ? state.lastSort : null
  const miss = state.lastMiss && state.t - state.lastMiss.at < FEEDBACK_MS ? state.lastMiss : null
  const front = state.belt[0]

  return (
    <div className={styles.room}>
      <div
        className={styles.belt}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div className={styles.rollers} aria-hidden style={{ "--t": state.t } as never} />
        <div className={styles.chute} aria-hidden>
          <Arrow dir="left" />
          <span className={styles.chuteLabel}>swipe</span>
          <Arrow dir="right" />
        </div>
        {state.belt.map((m, i) => (
          <Envelope
            key={m.id}
            mail={m}
            y={position(m, state.t)}
            front={i === 0}
            z={state.belt.length - i}
          />
        ))}
        <AnimatePresence>
          {sort ? <Flung key={`s${sort.at}`} mail={sort.mail} to={sort.to} /> : null}
          {miss ? <Dropped key={`m${miss.mail.id}`} mail={miss.mail} /> : null}
        </AnimatePresence>
        <AnimatePresence>
          {sort ? (
            <Verdict
              key={`v${sort.at}`}
              side={sort.to}
              good={sort.correct}
              text={
                sort.correct
                  ? `+${sort.points}`
                  : sort.mail.spam
                    ? `${sort.points} THAT WAS SPAM`
                    : `${sort.points} THAT WAS REAL`
              }
            />
          ) : miss ? (
            <Verdict key={`d${miss.at}`} side="drop" good={false} text="-10 DROPPED IT" />
          ) : null}
        </AnimatePresence>
        <span className={styles.liveRegion} aria-live="polite">
          {front ? `Next: ${front.name}, ${front.from}, "${front.subject}"` : "Belt empty"}
        </span>
      </div>
      <div className={styles.controls}>
        <button
          type="button"
          className={styles.inbox}
          aria-label="Inbox"
          data-flash={(sort?.to === "inbox" && sort.at) || undefined}
          {...press(() => act({ sort: "inbox" }))}
        >
          <Tray />
          <span>INBOX</span>
        </button>
        <button
          type="button"
          className={styles.spam}
          aria-label="Spam"
          data-flash={(sort?.to === "spam" && sort.at) || undefined}
          {...press(() => act({ sort: "spam" }))}
        >
          <span>SPAM</span>
          <Shredder />
        </button>
      </div>
    </div>
  )
}

export function EnvelopeBody({ mail }: { mail: Pick<Mail, "name" | "from" | "subject"> }) {
  return (
    <>
      <span className={styles.stamp} aria-hidden />
      <span className={styles.name}>{mail.name}</span>
      <span className={styles.from}>&lt;{mail.from}&gt;</span>
      <span className={styles.subject}>{mail.subject}</span>
    </>
  )
}

function Envelope(props: { mail: Mail; y: number; front: boolean; z: number }) {
  return (
    <div
      className={styles.envelope}
      data-front={props.front || undefined}
      style={{ "--y": props.y, zIndex: props.z } as never}
    >
      <EnvelopeBody mail={props.mail} />
    </div>
  )
}

const EASE = [0.22, 1, 0.36, 1] as const

function Flung({ mail, to }: { mail: Mail; to: Bin }) {
  const reduce = useReducedMotion()
  const dir = to === "inbox" ? -1 : 1
  return (
    <motion.div
      className={styles.envelope}
      data-ghost
      style={{ "--y": 1, zIndex: 20 } as never}
      initial={{ opacity: 1, x: "0%", rotate: 0 }}
      animate={
        reduce ? { opacity: 0 } : { opacity: 0, x: `${dir * 70}%`, rotate: dir * 8, scale: 0.8 }
      }
      transition={{ duration: 0.26, ease: EASE }}
    >
      <EnvelopeBody mail={mail} />
    </motion.div>
  )
}

function Dropped({ mail }: { mail: Mail }) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      className={styles.envelope}
      data-ghost
      data-dropped
      style={{ "--y": 1, zIndex: 20 } as never}
      initial={{ opacity: 1, y: "0%" }}
      animate={reduce ? { opacity: 0 } : { opacity: 0, y: "60%", rotate: -6 }}
      transition={{ duration: 0.28, ease: "easeIn" }}
    >
      <EnvelopeBody mail={mail} />
    </motion.div>
  )
}

function Verdict(props: { side: Bin | "drop"; good: boolean; text: string }) {
  const reduce = useReducedMotion()
  return (
    <motion.span
      className={styles.verdict}
      data-side={props.side}
      data-good={props.good || undefined}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.9, rotate: -4 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1, rotate: -4 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ duration: 0.18, ease: EASE }}
      aria-hidden
    >
      {props.text}
    </motion.span>
  )
}

function Arrow({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 16" className={styles.arrow} data-dir={dir}>
      <path d="M22 8H4M10 2 4 8l6 6" fill="none" stroke="currentColor" strokeWidth="3" />
    </svg>
  )
}

export function Tray() {
  return (
    <svg viewBox="0 0 40 30" className={styles.icon} aria-hidden>
      <path d="M2 14h10l3 6h10l3-6h10v14H2z" fill="#0f5a26" stroke="#062b12" strokeWidth="2" />
      <path d="M8 2h24l6 12H28l-3 6H15l-3-6H2z" fill="#f7f7f2" stroke="#062b12" strokeWidth="2" />
      <path d="M12 7h16M14 11h12" stroke="#2f6fd6" strokeWidth="2" />
    </svg>
  )
}

export function Shredder() {
  return (
    <svg viewBox="0 0 40 30" className={styles.icon} aria-hidden>
      <rect x="4" y="2" width="32" height="10" fill="#f7f7f2" stroke="#2a1300" strokeWidth="2" />
      <path d="M10 6h20" stroke="#d81e1e" strokeWidth="2" />
      <rect x="1" y="11" width="38" height="8" fill="#1d1d1d" />
      <path
        d="M7 19v10M12 19v8M17 19v10M22 19v7M27 19v10M32 19v8"
        stroke="#f7f7f2"
        strokeWidth="3"
      />
    </svg>
  )
}
