import { useId } from "react"
import styles from "./parts.module.css"

/** A glowing vacuum tube. Lit ones are lives left. */
export function Tube(props: { on: boolean }) {
  const id = useId()
  return (
    <svg className={styles.tube} viewBox="0 0 24 44" data-on={props.on} aria-hidden>
      <defs>
        <radialGradient id={`${id}glow`} cx="0.5" cy="0.55" r="0.55">
          <stop offset="0" stopColor="#fff4c2" />
          <stop offset="0.35" stopColor="#ffb030" />
          <stop offset="1" stopColor="#ff5a00" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path
        d="M4 34 V12 A8 8 0 0 1 20 12 V34 Z"
        className={styles.glass}
        stroke="#1d2a2c"
        strokeWidth="1.2"
      />
      {props.on ? <ellipse cx="12" cy="20" rx="8" ry="12" fill={`url(#${id}glow)`} /> : null}
      <path
        d="M9 30 V16 H15 V30 M12 16 V9"
        fill="none"
        className={styles.filament}
        strokeWidth="1.4"
      />
      <path d="M7 9 A5 3 0 0 1 17 9" fill="none" stroke="#fff" strokeWidth="1" opacity="0.6" />
      <rect x="2" y="33" width="20" height="9" rx="1.5" fill="#2a2420" stroke="#000" />
      <path d="M2 36 H22 M2 39 H22" stroke="#6b5a48" strokeWidth="0.8" />
    </svg>
  )
}

/** A small round analog gauge. `value` 0..1 sweeps the needle left to right. */
export function MiniGauge(props: { value: number; danger: boolean }) {
  const id = useId()
  const deg = (props.value * 2 - 1) * 120
  return (
    <svg className={styles.gauge} viewBox="0 0 40 40" aria-hidden>
      <defs>
        <linearGradient id={`${id}rim`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f6f7" />
          <stop offset="0.5" stopColor="#8d979c" />
          <stop offset="1" stopColor="#d5dade" />
        </linearGradient>
      </defs>
      <circle cx="20" cy="20" r="19" fill={`url(#${id}rim)`} stroke="#1b2224" />
      <circle cx="20" cy="20" r="15.5" fill="#f3ead0" stroke="#3a3428" strokeWidth="0.8" />
      <path d="M8.4 26.7 A13 13 0 0 1 6.9 17.7" fill="none" stroke="#d7261e" strokeWidth="3" />
      {Array.from({ length: 9 }, (_, i) => {
        const a = ((-120 + i * 30) * Math.PI) / 180
        return (
          <line
            key={i}
            x1={20 + 14 * Math.sin(a)}
            y1={20 - 14 * Math.cos(a)}
            x2={20 + 11 * Math.sin(a)}
            y2={20 - 11 * Math.cos(a)}
            stroke="#2a2418"
            strokeWidth="1"
          />
        )
      })}
      <g transform={`rotate(${deg} 20 20)`}>
        <path
          d="M18.8 22 L19.6 7 H20.4 L21.2 22 Z"
          fill={props.danger ? "#ff3a1e" : "#1d2a2c"}
          stroke="#000"
          strokeWidth="0.4"
        />
      </g>
      <circle cx="20" cy="20" r="2.4" fill="#59646a" stroke="#000" strokeWidth="0.5" />
    </svg>
  )
}

/** A flat-head rivet. */
export function Rivet(props: { className?: string }) {
  return <span className={`${styles.rivet} ${props.className ?? ""}`} aria-hidden />
}
