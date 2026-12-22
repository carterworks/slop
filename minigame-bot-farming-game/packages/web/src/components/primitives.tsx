import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { Meter, MeterIndicator, MeterTrack } from "@ui-sdk/solid/meter"
import type { BotView, DeviceStatus } from "@farm/sim"
import { formatMoney, formatNumber } from "../format.ts"
import { onGameEvent } from "../state/events.ts"
import { focusedDevice } from "../state/focus.ts"
import { PERSONAL_ID } from "../state/constants.ts"
import { Icon, type IconName } from "./icons.tsx"

const reduceMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

export function NumberTicker(props: { value: number; format?: (value: number) => string; class?: string }) {
  const [display, setDisplay] = createSignal(0)
  let frame = 0
  let current: number | null = null

  createEffect(
    () => props.value,
    (target) => {
      cancelAnimationFrame(frame)
      if (current === null || reduceMotion() || !Number.isFinite(target) || current === target) {
        current = target
        setDisplay(target)
        return
      }
      const from = current
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 420)
        const eased = 1 - (1 - t) ** 3
        current = from + (target - from) * eased
        setDisplay(current)
        if (t < 1) frame = requestAnimationFrame(step)
        else {
          current = target
          setDisplay(target)
        }
      }
      frame = requestAnimationFrame(step)
      return () => cancelAnimationFrame(frame)
    },
  )

  const format = (value: number) => (props.format ?? formatNumber)(value)
  return <span class={props.class}>{format(display())}</span>
}

export function KpiCard(props: {
  label: string
  value: number
  format?: (value: number) => string
  hint?: string
  icon?: IconName
  tone?: "good" | "warn" | "bad" | "accent"
  testid?: string
}) {
  return (
    <div class={["kpi", props.tone ? `kpi-${props.tone}` : ""]} data-testid={props.testid}>
      <div class="kpi-head">
        <span class="kpi-label">{props.label}</span>
        {props.icon ? (
          <span class="kpi-icon">
            <Icon name={props.icon} size={16} />
          </span>
        ) : null}
      </div>
      <div class="kpi-value">
        <NumberTicker value={props.value} format={props.format} />
      </div>
      {props.hint ? <div class="kpi-hint">{props.hint}</div> : null}
    </div>
  )
}

const STATUS_LABEL: Record<DeviceStatus, string> = {
  off: "Off",
  idle: "Idle",
  playing: "Playing",
  over: "Between rounds",
  ad: "Watching ad",
  flagged: "Flagged",
  resetting: "Resetting",
}

export function StatusPill(props: { status: DeviceStatus; pulse?: boolean }) {
  return (
    <span class={["pill", `pill-${props.status}`, props.pulse ? "pill-pulse" : ""]}>
      {STATUS_LABEL[props.status] ?? props.status}
    </span>
  )
}

const BOT_LABEL: Record<BotView["state"], string> = {
  starting: "Bot starting",
  running: "Bot running",
  lagging: "Bot lagging",
  crashed: "Bot crashed",
  stopped: "No bot",
  paused: "Bot paused",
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
    <span class={["badge", `badge-${tone()}`]} title={props.bot?.lastError ?? undefined}>
      <Icon name="bot" size={13} /> {props.bot ? (BOT_LABEL[props.bot.state] ?? props.bot.state) : "No bot"}
    </span>
  )
}

export function SuspicionMeter(props: { value: number; label?: boolean }) {
  const tone = () => (props.value >= 75 ? "bad" : props.value >= 40 ? "warn" : "good")
  return (
    <Meter
      value={props.value}
      min={0}
      max={100}
      class={["suspicion", `suspicion-${tone()}`]}
      aria-label={`Suspicion ${Math.round(props.value)} of 100`}
    >
      <MeterTrack class="suspicion-track">
        <MeterIndicator class="suspicion-fill" />
      </MeterTrack>
      {props.label === false ? null : <span class="suspicion-label">{Math.round(props.value)}</span>}
    </Meter>
  )
}

export function Sparkline(props: { values: readonly number[]; height?: number }) {
  const width = 240
  const path = createMemo(() => {
    const height = props.height ?? 64
    const data = props.values.length > 1 ? props.values : [0, ...(props.values.length ? props.values : [0])]
    let max = 0
    for (const value of data) if (value > max) max = value
    const step = width / Math.max(1, data.length - 1)
    let line = ""
    data.forEach((value, index) => {
      const x = index * step
      const y = height - 4 - (max === 0 ? 0 : (value / max) * (height - 10))
      line += `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`
    })
    return { line, area: `${line}L${width},${height}L0,${height}Z` }
  })

  return (
    <svg class="sparkline" viewBox={`0 0 ${width} ${props.height ?? 64}`} preserveAspectRatio="none" aria-hidden="true">
      <path class="spark-area" d={path().area} />
      <path class="spark-line" d={path().line} pathLength={1} />
    </svg>
  )
}

const TOAST_ICON: Record<"info" | "success" | "warn" | "error", IconName> = {
  info: "spark",
  success: "check",
  warn: "alert",
  error: "alert",
}

export { TOAST_ICON }

interface Floater {
  id: number
  amount: number
  left: number
}

let floaterId = 1

export function FloaterLayer(props: { deviceId: string }) {
  const [items, setItems] = createSignal<readonly Floater[]>([])

  onSettled(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const off = onGameEvent((event) => {
      if (event.type !== "adPaid") return
      if (event.deviceId !== PERSONAL_ID && event.deviceId !== focusedDevice() && props.deviceId !== event.deviceId)
        return
      const id = floaterId++
      const left = 18 + Math.random() * 50
      setItems((current) => [...current, { id, amount: event.amount, left }])
      const timer = setTimeout(() => {
        setItems((current) => current.filter((item) => item.id !== id))
        timers.delete(timer)
      }, 1100)
      timers.add(timer)
    })
    return () => {
      off()
      for (const timer of timers) clearTimeout(timer)
    }
  })

  return (
    <div class="floaters" aria-hidden="true">
      <For each={items()}>
        {(item) => (
          <span class="floater" style={{ left: `${item.left}%` }}>
            +{formatMoney(item.amount)}
          </span>
        )}
      </For>
    </div>
  )
}

export function Stat(props: { label: string; value: string }) {
  return (
    <div class="stat">
      <span class="stat-label">{props.label}</span>
      <span class="stat-value">{props.value}</span>
    </div>
  )
}
