import type { Json } from "./contract.ts"
import styles from "./kit.module.css"

/** Helpers for reading a bot's untyped view JSON in Mini views. */
export const asObject = (v: Json | undefined): Record<string, Json> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, Json>) : {}
export const asNumber = (v: Json | undefined, fallback = 0) =>
  typeof v === "number" ? v : fallback
export const asArray = (v: Json | undefined): readonly Json[] => (Array.isArray(v) ? v : [])

export type MiniTone = "empty" | "on" | "good" | "bad" | "gold" | "faded"

/** A grid of small terminal-style cells for FARMhand's live bot view. */
export function MiniGrid(props: {
  columns: number
  cells: readonly { label: string; tone: MiniTone }[]
}) {
  return (
    <div
      className={styles.grid}
      style={{ gridTemplateColumns: `repeat(${props.columns}, 1fr)` }}
      aria-hidden
    >
      {props.cells.map((c, i) => (
        <span key={i} className={styles.cell} data-tone={c.tone}>
          {c.label}
        </span>
      ))}
    </div>
  )
}

/** A one-line text readout for FARMhand's live bot view. */
export function MiniText(props: { text: string; dim?: string }) {
  return (
    <div className={styles.text} aria-hidden>
      {props.text}
      {props.dim ? <span className={styles.dim}> {props.dim}</span> : null}
    </div>
  )
}

/** A horizontal track with a highlighted zone and a marker, values 0..1. */
export function MiniTrack(props: { zone: readonly [number, number]; marker: number }) {
  const [a, b] = props.zone
  return (
    <div className={styles.track} aria-hidden>
      <span className={styles.zone} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }} />
      <span className={styles.marker} style={{ left: `${props.marker * 100}%` }} />
    </div>
  )
}
