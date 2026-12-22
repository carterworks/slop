import { createMemo } from "solid-js"
import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/solid/meter"
import type { BotView, DeviceStatus } from "@farm/sim"
import { Icon } from "../../components/icons.tsx"

export function Kpi(props: {
  label: string
  value: string
  hint?: string
  tone?: "accent" | "good" | "warn" | "bad"
  icon?: Parameters<typeof Icon>[0]["name"]
  testid?: string
}) {
  return (
    <div class={["at-kpi", props.tone ? `at-kpi-${props.tone}` : ""]} data-testid={props.testid}>
      <div class="at-kpi-head">
        <span>{props.label}</span>
        {props.icon ? (
          <span class="at-kpi-icon">
            <Icon name={props.icon} size={15} />
          </span>
        ) : null}
      </div>
      <div class="at-kpi-value">{props.value}</div>
      {props.hint ? <div class="at-kpi-hint">{props.hint}</div> : null}
    </div>
  )
}

const STATUS_LABEL: Record<DeviceStatus, string> = {
  off: "Off",
  idle: "Idle",
  playing: "Playing",
  over: "Between rounds",
  ad: "Watching ad",
  flagged: "Suspended",
  resetting: "Resetting",
}

export function StatusPill(props: { status: DeviceStatus }) {
  return <span class={["at-pill", `at-pill-${props.status}`]}>{STATUS_LABEL[props.status] ?? props.status}</span>
}

const BOT_LABEL: Record<BotView["state"], string> = {
  starting: "starting",
  running: "running",
  lagging: "lagging",
  crashed: "crashed",
  stopped: "no script",
  paused: "paused",
}

export function BotBadge(props: { bot: BotView | null }) {
  const tone = () => {
    const state = props.bot?.state
    if (state === "running") return "good"
    if (state === "lagging") return "warn"
    if (state === "crashed") return "bad"
    return "muted"
  }
  return (
    <span class={["at-badge", `at-badge-${tone()}`]} title={props.bot?.lastError ?? undefined}>
      <Icon name="bot" size={12} /> {props.bot ? (BOT_LABEL[props.bot.state] ?? props.bot.state) : "no script"}
    </span>
  )
}

export function SuspicionMeter(props: { value: number }) {
  const tone = () => (props.value >= 75 ? "bad" : props.value >= 40 ? "warn" : "good")
  return (
    <Meter
      value={props.value}
      min={0}
      max={100}
      class={["at-suspicion", `at-suspicion-${tone()}`]}
      aria-label={`Suspicion ${Math.round(props.value)} of 100`}
    >
      <MeterTrack class="at-suspicion-track">
        <MeterIndicator class="at-suspicion-fill" />
      </MeterTrack>
      <span class="at-suspicion-label">{Math.round(props.value)}</span>
    </Meter>
  )
}

export function Stat(props: { label: string; value: string }) {
  return (
    <div class="at-stat">
      <span class="at-stat-label">{props.label}</span>
      <span class="at-stat-value">{props.value}</span>
    </div>
  )
}

export function Sparkline(props: { values: readonly number[]; height?: number }) {
  const width = 320
  const height = () => props.height ?? 84
  const path = createMemo(() => {
    const data = props.values.length > 1 ? props.values : [0, ...(props.values.length ? props.values : [0])]
    let max = 0
    for (const value of data) if (value > max) max = value
    const step = width / Math.max(1, data.length - 1)
    let line = ""
    for (const [index, value] of data.entries()) {
      const x = index * step
      const y = height() - 5 - (max === 0 ? 0 : (value / max) * (height() - 12))
      line += `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`
    }
    return { line, area: `${line}L${width},${height()}L0,${height()}Z` }
  })

  return (
    <svg class="at-spark" viewBox={`0 0 ${width} ${height()}`} preserveAspectRatio="none" aria-hidden="true">
      <path class="at-spark-area" d={path().area} />
      <path class="at-spark-line" d={path().line} pathLength={1} />
    </svg>
  )
}

export function EmptySlot(props: { onClick: () => void; label?: string }) {
  return (
    <button class="at-slot" onClick={props.onClick} data-testid="autotap-empty-slot">
      <span class="at-slot-plus">
        <Icon name="plus" size={20} />
      </span>
      <span>{props.label ?? "Empty slot"}</span>
      <small>Add an instance</small>
    </button>
  )
}
