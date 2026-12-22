import { useId, type JSX } from "react"
import { DISC_UNITS, UNITS, type DownloadFile, type Kind } from "./model.ts"
import styles from "./LeechView.module.css"

export const KIND_COLOR: Record<Kind, string> = {
  mp3: "#3ad1ff",
  zip: "#ffd23a",
  wmv: "#ff8a2f",
  avi: "#c37bff",
  iso: "#8dff4a",
  movie: "#ff4f8b",
  virus: "#e8001c",
}

const K = { stroke: "#06121f", strokeWidth: 2.5, strokeLinejoin: "round" } as const

const ICONS: Record<Kind, JSX.Element> = {
  mp3: (
    <>
      <path d="M17 30 V9 L32 6 V26" fill="none" {...K} strokeWidth={3.5} />
      <ellipse cx="13" cy="30" rx="5" ry="4" fill={KIND_COLOR.mp3} {...K} />
      <ellipse cx="28" cy="27" rx="5" ry="4" fill={KIND_COLOR.mp3} {...K} />
    </>
  ),
  zip: (
    <>
      <rect x="7" y="8" width="26" height="25" fill={KIND_COLOR.zip} {...K} />
      <path d="M7 15 H33" {...K} />
      <rect x="17" y="13" width="6" height="9" fill="#fff" {...K} strokeWidth={2} />
      <path d="M20 22 V30" stroke="#06121f" strokeWidth="2" strokeDasharray="2 2" />
    </>
  ),
  wmv: (
    <>
      <rect x="5" y="9" width="30" height="22" rx="3" fill={KIND_COLOR.wmv} {...K} />
      <path d="M16 14 L26 20 L16 26 Z" fill="#fff" {...K} strokeWidth={2} />
    </>
  ),
  avi: (
    <>
      <rect x="6" y="7" width="28" height="26" fill={KIND_COLOR.avi} {...K} />
      {[11, 18, 25].map((y) => (
        <g key={y}>
          <rect x="8" y={y} width="4" height="4" fill="#06121f" />
          <rect x="28" y={y} width="4" height="4" fill="#06121f" />
        </g>
      ))}
      <rect x="14" y="11" width="12" height="18" fill="#fff" {...K} strokeWidth={2} />
    </>
  ),
  iso: (
    <>
      <circle cx="20" cy="20" r="14" fill={KIND_COLOR.iso} {...K} />
      <circle cx="20" cy="20" r="4" fill="#fff" {...K} strokeWidth={2} />
      <path d="M12 12 A11 11 0 0 1 20 9" fill="none" stroke="#fff" strokeWidth="2" />
    </>
  ),
  movie: (
    <>
      <path d="M5 15 H35 V33 H5 Z" fill={KIND_COLOR.movie} {...K} />
      <path d="M5 15 L33 7 L35 13 L7 21 Z" fill="#fff" {...K} />
      <path d="M12 13 L15 18 M20 11 L23 16 M28 9 L31 14" stroke="#06121f" strokeWidth="2.5" />
    </>
  ),
  virus: (
    <>
      <rect x="5" y="6" width="30" height="28" fill="#d8d8d8" {...K} />
      <rect x="5" y="6" width="30" height="7" fill="#1a3fbf" {...K} />
      <circle cx="20" cy="24" r="7" fill={KIND_COLOR.virus} {...K} strokeWidth={2} />
      <path d="M17 22 h1 M22 22 h1 M17 27 Q20 25 23 27" stroke="#fff" strokeWidth="2" />
    </>
  ),
}

export function FileIcon({ kind }: { kind: Kind }) {
  return (
    <svg viewBox="0 0 40 40" className={styles.icon} aria-hidden>
      {ICONS[kind]}
    </svg>
  )
}

const rad = (d: number) => ((d - 90) * Math.PI) / 180
const point = (r: number, a: number) =>
  `${(50 + r * Math.cos(a)).toFixed(2)} ${(50 + r * Math.sin(a)).toFixed(2)}`

function sector(i: number, r0: number, r1: number) {
  const step = 360 / DISC_UNITS
  const gap = 2.2
  const a0 = rad(i * step + gap / 2)
  const a1 = rad((i + 1) * step - gap / 2)
  return `M${point(r1, a0)} A${r1} ${r1} 0 0 1 ${point(r1, a1)} L${point(r0, a1)} A${r0} ${r0} 0 0 0 ${point(r0, a0)} Z`
}

export type Ghost = { readonly kind: Kind; readonly tone: "fits" | "perfect" | "no" }

/** A CD-R drawn as seven 100 MB wedges, colored by the file sitting on each one. */
export function Disc(props: { files: readonly DownloadFile[]; ghost?: Ghost | undefined }) {
  const cells: { color: string; ghost: Ghost["tone"] | null }[] = []
  for (const f of props.files) {
    for (let u = 0; u < UNITS[f.kind]; u++) cells.push({ color: KIND_COLOR[f.kind], ghost: null })
  }
  if (props.ghost && props.ghost.tone !== "no") {
    for (let u = 0; u < UNITS[props.ghost.kind] && cells.length < DISC_UNITS; u++) {
      cells.push({ color: KIND_COLOR[props.ghost.kind], ghost: props.ghost.tone })
    }
  }
  // Per-instance id: a gradient defined inside a hidden tab's SVG can't paint a visible one.
  const foil = useId()
  return (
    <svg viewBox="0 0 100 100" className={styles.discArt} aria-hidden>
      <defs>
        <radialGradient id={foil} cx="0.35" cy="0.3" r="0.9">
          <stop offset="0" stopColor="#f4f7ff" />
          <stop offset="0.45" stopColor="#9aa7c4" />
          <stop offset="0.7" stopColor="#d6c2ff" />
          <stop offset="1" stopColor="#7d8bb0" />
        </radialGradient>
      </defs>
      <circle cx="50" cy="50" r="48" fill={`url(#${foil})`} stroke="#06121f" strokeWidth="3" />
      {Array.from({ length: DISC_UNITS }, (_, i) => {
        const c = cells[i]
        return (
          <path
            key={i}
            d={sector(i, 19, 45)}
            fill={c ? c.color : "rgb(6 18 31 / 0.3)"}
            stroke="#06121f"
            strokeWidth={c ? 2 : 1}
            opacity={c?.ghost ? 0.45 : 1}
            strokeDasharray={c?.ghost ? "4 3" : undefined}
          />
        )
      })}
      <circle cx="50" cy="50" r="15" fill="#e9eefc" stroke="#06121f" strokeWidth="2.5" />
      <circle cx="50" cy="50" r="6" fill="#06121f" />
      <path d="M22 26 A34 34 0 0 1 40 15" fill="none" stroke="#fff" strokeWidth="3" opacity="0.7" />
    </svg>
  )
}

/** The LeechLord mascot: a lime leech in shades, chewing a cable. */
export function Leech() {
  return (
    <svg viewBox="0 0 120 70" className={styles.leechArt} aria-hidden>
      <path d="M2 58 C20 40 30 66 50 52" fill="none" stroke="#06121f" strokeWidth="6" />
      <path d="M2 58 C20 40 30 66 50 52" fill="none" stroke="#ffb000" strokeWidth="3" />
      <path
        d="M44 54 C44 30 60 14 82 14 C104 14 116 28 116 44 C116 58 104 64 88 64 L54 64 C48 64 44 60 44 54 Z"
        fill="#8dff4a"
        stroke="#06121f"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <path d="M60 40 C70 46 92 48 110 44" fill="none" stroke="#3a9a12" strokeWidth="3" />
      <path d="M58 28 H104 L100 38 H86 L82 31 L78 38 H62 Z" fill="#06121f" />
      <path d="M66 30 H72" stroke="#3ad1ff" strokeWidth="2" />
      <path d="M90 30 H96" stroke="#3ad1ff" strokeWidth="2" />
      <path d="M50 56 Q54 50 58 56" fill="#ff4f8b" stroke="#06121f" strokeWidth="2.5" />
    </svg>
  )
}
