import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { JSX } from "react"
import { press } from "../input.ts"
import {
  COLUMNS,
  TITLES,
  type Fx,
  type FxKind,
  type PopAction,
  type PopState,
  type Popup,
} from "./model.ts"
import styles from "./PopView.module.css"

const FX_MS = 700
const EASE = [0.19, 1, 0.22, 1] as const

const FX_TEXT: Record<FxKind, string | null> = {
  closed: null,
  bonus: null,
  cancel: null,
  lost: "MISSED $",
  popped: "POP! x2",
  oops: "OOPS!",
  ram: "-1 RAM",
}

export function PopView({ state, act }: { state: PopState; act: (a: PopAction) => void }) {
  const fresh = state.fx.filter((f) => state.t - f.at < FX_MS)
  const hurt = state.hurtAt !== null && state.t - state.hurtAt < 500
  return (
    <div className={styles.desktop} data-hurt={hurt || undefined}>
      <DesktopIcons />
      <AnimatePresence>
        {state.popups.map((p) => (
          <Window key={p.id} p={p} t={state.t} act={act} />
        ))}
      </AnimatePresence>
      {fresh.map((f) => (
        <FxPop key={f.id} fx={f} />
      ))}
    </div>
  )
}

const slotPos = (slot: number, dx: number, dy: number) => {
  const col = slot % COLUMNS
  const row = Math.floor(slot / COLUMNS)
  return { left: `${col * 33.33 + 0.4 + dx * 1.9}%`, top: `${row * 33.33 + 0.4 + dy * 1.9}%` }
}

function Window({ p, t, act }: { p: Popup; t: number; act: (a: PopAction) => void }) {
  const reduce = useReducedMotion()
  const title = TITLES[p.kind][p.variant] ?? ""
  const life = Math.max(0, (p.expiresAt - t) / (p.expiresAt - p.bornAt))
  const bodyLabel =
    p.kind === "bonus" ? `Claim ${title}` : p.kind === "fake" ? `Cancel ${title}` : `Open ${title}`
  return (
    <motion.div
      className={styles.win}
      data-kind={p.kind}
      data-corner={p.corner}
      data-urgent={life < 0.3 || undefined}
      style={{ ...slotPos(p.slot, p.dx, p.dy), zIndex: p.id }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.8, y: 6 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
      transition={{ duration: 0.18, ease: EASE }}
    >
      <div className={styles.bar}>
        <span className={styles.barIcon} aria-hidden />
        <span className={styles.barTitle}>{title}</span>
      </div>
      <button
        type="button"
        className={styles.body}
        aria-label={bodyLabel}
        {...press(() => act({ click: p.id }))}
      >
        <Art p={p} />
      </button>
      <span className={styles.fuse} aria-hidden>
        <span className={styles.fuseFill} style={{ transform: `scaleX(${life})` }} />
      </span>
      <button
        type="button"
        className={styles.close}
        data-corner={p.corner}
        aria-label={`Close ${title}`}
        {...press(() => act({ close: p.id }))}
      >
        <svg viewBox="0 0 10 10" aria-hidden>
          <path d="M2 2 8 8M8 2 2 8" />
        </svg>
      </button>
    </motion.div>
  )
}

const AD_LINES = ["CLICK HERE!!", "100% FREE", "ACT NOW!!", "LIMITED!!", "NO CATCH!"] as const

function Art({ p }: { p: Popup }): JSX.Element {
  if (p.kind === "bonus") {
    return (
      <span className={styles.art}>
        <Coins />
        <span className={styles.shout}>CLICK ME!</span>
      </span>
    )
  }
  if (p.kind === "fake") {
    return (
      <span className={styles.art}>
        <span className={styles.alertRow}>
          <Warning />
          <span className={styles.alertText}>Your PC is infected!</span>
        </span>
        <span className={styles.cancel}>Cancel</span>
      </span>
    )
  }
  const Icon = AD_ICONS[p.variant % AD_ICONS.length] ?? Smiley
  return (
    <span className={styles.art}>
      <Icon />
      <span className={styles.shout}>{AD_LINES[p.variant % AD_LINES.length]}</span>
    </span>
  )
}

function FxPop({ fx }: { fx: Fx }) {
  const reduce = useReducedMotion()
  const text = fx.points > 0 ? `+${fx.points}` : FX_TEXT[fx.kind]
  if (!text) return null
  const col = fx.slot % COLUMNS
  const row = Math.floor(fx.slot / COLUMNS)
  return (
    <motion.span
      className={styles.fx}
      data-kind={fx.kind}
      style={{ left: `${col * 33.33 + 16.6}%`, top: `${row * 33.33 + 14}%` }}
      initial={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1.25 }}
      animate={reduce ? { opacity: [1, 1, 0] } : { opacity: [1, 1, 0], y: [0, -14, -26], scale: 1 }}
      transition={{ duration: FX_MS / 1000, times: [0, 0.4, 1], ease: "easeOut" }}
      aria-hidden
    >
      {text}
    </motion.span>
  )
}

function DesktopIcons() {
  return (
    <div className={styles.icons} aria-hidden>
      <span className={styles.icon}>
        <svg viewBox="0 0 24 24">
          <rect x="3" y="4" width="18" height="12" fill="#c9d2ff" stroke="#000" />
          <rect x="5" y="6" width="14" height="8" fill="#3b1f8f" />
          <rect x="8" y="17" width="8" height="3" fill="#9aa3d6" stroke="#000" />
        </svg>
        My PC
      </span>
      <span className={styles.icon}>
        <svg viewBox="0 0 24 24">
          <path d="M6 7h12l-1.5 14h-9Z" fill="#9de3ff" stroke="#000" />
          <rect x="5" y="4" width="14" height="3" fill="#6fb7d6" stroke="#000" />
        </svg>
        Trash
      </span>
      <span className={styles.icon}>
        <svg viewBox="0 0 24 24">
          <path d="M3 6h7l2 2h9v12H3Z" fill="#ffd84a" stroke="#000" />
        </svg>
        Stuff
      </span>
    </div>
  )
}

const Smiley = () => (
  <svg className={styles.pic} viewBox="0 0 32 32" aria-hidden>
    <circle cx="16" cy="16" r="13" fill="#ffe94a" stroke="#000" strokeWidth="2" />
    <circle cx="11.5" cy="13" r="2" />
    <circle cx="20.5" cy="13" r="2" />
    <path d="M9 19q7 7 14 0" fill="none" stroke="#000" strokeWidth="2" />
  </svg>
)

const Player = () => (
  <svg className={styles.pic} viewBox="0 0 32 32" aria-hidden>
    <rect x="8" y="3" width="16" height="26" rx="3" fill="#f4f4f4" stroke="#000" strokeWidth="2" />
    <rect x="11" y="6" width="10" height="8" fill="#5fd0ff" />
    <circle cx="16" cy="21" r="4.5" fill="none" stroke="#000" strokeWidth="2" />
  </svg>
)

const Ink = () => (
  <svg className={styles.pic} viewBox="0 0 32 32" aria-hidden>
    <path
      d="M16 3q9 12 9 18a9 9 0 0 1-18 0q0-6 9-18Z"
      fill="#ff2fa8"
      stroke="#000"
      strokeWidth="2"
    />
    <path d="M12 21q0 4 4 5" fill="none" stroke="#fff" strokeWidth="2" />
  </svg>
)

const Phone = () => (
  <svg className={styles.pic} viewBox="0 0 32 32" aria-hidden>
    <rect x="9" y="5" width="14" height="24" rx="2" fill="#7a4dff" stroke="#000" strokeWidth="2" />
    <rect x="11" y="8" width="10" height="7" fill="#b8ff3a" />
    <path d="M12 19h2M16 19h2M20 19h0M12 23h2M16 23h2" stroke="#fff" strokeWidth="2" />
    <path d="M15 5V1" stroke="#000" strokeWidth="2" />
  </svg>
)

const Burst = () => (
  <svg className={styles.pic} viewBox="0 0 32 32" aria-hidden>
    <path
      d="M16 1l3.5 8 8.5-2-4.5 7.5L31 19l-8 2.5 1 8.5-8-4-8 4 1-8.5L1 19l7.5-4.5L4 7l8.5 2Z"
      fill="#ff4a1c"
      stroke="#000"
      strokeWidth="1.5"
    />
    <text x="16" y="20" textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff">
      30
    </text>
  </svg>
)

const AD_ICONS = [Smiley, Player, Ink, Phone, Burst] as const

const Coins = () => (
  <svg className={styles.pic} viewBox="0 0 32 32" aria-hidden>
    <ellipse cx="16" cy="24" rx="11" ry="4" fill="#c98a00" stroke="#000" strokeWidth="1.5" />
    <ellipse cx="16" cy="20" rx="11" ry="4" fill="#ffc21a" stroke="#000" strokeWidth="1.5" />
    <ellipse cx="16" cy="16" rx="11" ry="4" fill="#ffd84a" stroke="#000" strokeWidth="1.5" />
    <circle cx="16" cy="9" r="7" fill="#fff36b" stroke="#000" strokeWidth="1.5" />
    <text x="16" y="12.5" textAnchor="middle" fontSize="10" fontWeight="700">
      $
    </text>
  </svg>
)

const Warning = () => (
  <svg className={styles.warn} viewBox="0 0 32 32" aria-hidden>
    <path d="M16 3 30 28H2Z" fill="#ffd200" stroke="#000" strokeWidth="2" strokeLinejoin="round" />
    <path d="M16 11v9" stroke="#000" strokeWidth="3" />
    <circle cx="16" cy="24" r="1.7" />
  </svg>
)
