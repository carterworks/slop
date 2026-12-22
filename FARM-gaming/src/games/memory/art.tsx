import { useId, type JSX } from "react"
import type { Symbol } from "./model.ts"
import styles from "./art.module.css"

export const LABELS: Record<Symbol, string> = {
  disk: "floppy disk",
  mouse: "mouse",
  modem: "modem",
  cd: "CD",
  phone: "cell phone",
  camera: "camera",
  joystick: "joystick",
  globe: "globe",
}

const S = {
  stroke: "#2c4a63",
  strokeWidth: 1.6,
  strokeLinejoin: "round",
  strokeLinecap: "round",
} as const

/** Glossy product-shot gadgets, in the style of a 2006 electronics catalog. */
export function Gadget({ symbol }: { symbol: Symbol }) {
  const id = useId()
  const g = (name: string) => `url(#${id}${name})`
  return (
    <svg viewBox="0 0 48 48" className={styles.art}>
      <defs>
        <Grad id={`${id}blue`} top="#7cc8ff" bottom="#1561c4" />
        <Grad id={`${id}silver`} top="#ffffff" bottom="#a9b7c4" />
        <Grad id={`${id}graphite`} top="#7d8a96" bottom="#2b3540" />
        <Grad id={`${id}red`} top="#ff8a8a" bottom="#d0141e" />
        <Grad id={`${id}green`} top="#c8ff8a" bottom="#3aa52a" />
        <Grad id={`${id}orange`} top="#ffd27a" bottom="#f07a00" />
        <Grad id={`${id}aqua`} top="#bff6ff" bottom="#18a8c8" />
        <Grad id={`${id}pink`} top="#ffc2ea" bottom="#e0409a" />
      </defs>
      <ellipse cx="24" cy="45" rx="15" ry="2" fill="#2c4a63" opacity="0.18" />
      {ART[symbol](g)}
    </svg>
  )
}

function Grad(props: { id: string; top: string; bottom: string }) {
  return (
    <linearGradient id={props.id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stopColor={props.top} />
      <stop offset="1" stopColor={props.bottom} />
    </linearGradient>
  )
}

const ART: Record<Symbol, (g: (name: string) => string) => JSX.Element> = {
  disk: (g) => (
    <>
      <path d="M8 6 H36 L42 12 V42 H8 Z" fill={g("blue")} {...S} />
      <rect x="15" y="6" width="17" height="12" rx="1" fill={g("silver")} {...S} />
      <rect x="25" y="8" width="4" height="8" rx="1" fill="#1561c4" />
      <rect x="13" y="25" width="23" height="17" rx="1.5" fill="#fff" {...S} />
      <path d="M16 30 H33 M16 35 H28" stroke="#7cc8ff" strokeWidth="1.6" />
    </>
  ),
  mouse: (g) => (
    <>
      <path d="M24 4 C24 10 30 8 30 14" fill="none" stroke="#9aa9b8" strokeWidth="2" />
      <rect x="11" y="14" width="26" height="30" rx="13" fill={g("silver")} {...S} />
      <path d="M11.5 26 H36.5 M24 14 V26" {...S} fill="none" />
      <rect x="22" y="17" width="4" height="7" rx="2" fill={g("aqua")} />
    </>
  ),
  modem: (g) => (
    <>
      <path d="M4 22 L10 14 H38 L44 22 Z" fill={g("graphite")} {...S} />
      <rect x="4" y="22" width="40" height="14" rx="2" fill={g("silver")} {...S} />
      <circle cx="12" cy="29" r="2.4" fill={g("green")} />
      <circle cx="19" cy="29" r="2.4" fill={g("green")} />
      <circle cx="26" cy="29" r="2.4" fill={g("orange")} />
      <path d="M33 27 H40 M33 31 H40" stroke="#9aa9b8" strokeWidth="1.6" />
      <path
        d="M34 10 Q38 6 42 10 M31 8 Q38 1 45 8"
        fill="none"
        stroke="#18a8c8"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </>
  ),
  cd: (g) => (
    <>
      <circle cx="24" cy="24" r="19" fill={g("silver")} {...S} />
      <path d="M24 5 A19 19 0 0 1 43 24 L31 24 A7 7 0 0 0 24 17 Z" fill={g("pink")} opacity="0.7" />
      <path d="M24 43 A19 19 0 0 1 5 24 L17 24 A7 7 0 0 0 24 31 Z" fill={g("aqua")} opacity="0.8" />
      <circle cx="24" cy="24" r="19" fill="none" {...S} />
      <circle cx="24" cy="24" r="6" fill="#fff" {...S} />
      <circle cx="24" cy="24" r="2" fill="#cfd8e0" />
    </>
  ),
  phone: (g) => (
    <>
      <rect x="20" y="3" width="4" height="10" rx="2" fill={g("graphite")} />
      <rect x="13" y="10" width="22" height="35" rx="6" fill={g("graphite")} {...S} />
      <rect x="16.5" y="14" width="15" height="11" rx="2" fill={g("aqua")} />
      {[29, 34, 39].map((y) =>
        [18, 24, 30].map((x) => (
          <rect key={`${x}${y}`} x={x - 2.2} y={y} width="4.4" height="3" rx="1.5" fill="#dfe8f0" />
        )),
      )}
    </>
  ),
  camera: (g) => (
    <>
      <path d="M16 12 L19 7 H29 L32 12 Z" fill={g("graphite")} {...S} />
      <rect x="4" y="12" width="40" height="28" rx="5" fill={g("silver")} {...S} />
      <circle cx="24" cy="26" r="10.5" fill={g("graphite")} {...S} />
      <circle cx="24" cy="26" r="6" fill={g("blue")} />
      <circle cx="21.5" cy="23.5" r="2" fill="#fff" opacity="0.85" />
      <rect x="35" y="15" width="6" height="4" rx="1" fill={g("orange")} />
    </>
  ),
  joystick: (g) => (
    <>
      <rect x="6" y="32" width="36" height="12" rx="5" fill={g("graphite")} {...S} />
      <rect x="22" y="16" width="4" height="18" rx="2" fill={g("silver")} {...S} />
      <circle cx="24" cy="12" r="8" fill={g("red")} {...S} />
      <ellipse cx="21.5" cy="8.5" rx="3" ry="2" fill="#fff" opacity="0.8" />
      <circle cx="36" cy="38" r="3" fill={g("green")} />
    </>
  ),
  globe: (g) => (
    <>
      <circle cx="24" cy="24" r="19" fill={g("blue")} {...S} />
      <path
        d="M12 12 C18 14 16 20 22 21 C26 22 24 28 19 30 C15 32 10 28 8 22 Z M30 8 C34 12 30 16 34 18 C40 20 42 26 40 30 C36 30 32 26 30 28 C28 24 30 20 27 16 Z"
        fill={g("green")}
      />
      <circle cx="24" cy="24" r="19" fill="none" {...S} />
      <ellipse cx="18" cy="13" rx="8" ry="4.5" fill="#fff" opacity="0.45" />
    </>
  ),
}

/** A four-point twinkle, for matched cards. */
export function Sparkle() {
  return (
    <svg viewBox="0 0 20 20" className={styles.sparkle}>
      <path d="M10 0 L12 8 L20 10 L12 12 L10 20 L8 12 L0 10 L8 8 Z" fill="#fff" />
      <circle cx="10" cy="10" r="2.5" fill="#bff6ff" />
    </svg>
  )
}
