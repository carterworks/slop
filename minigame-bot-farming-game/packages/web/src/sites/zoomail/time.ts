import { TICK_HZ } from "@farm/sim"

/** Times in the mail UI use game time, so they freeze while the simulation is paused. */
export function timeAgo(receivedTick: number, nowTick: number): string {
  const seconds = Math.max(0, Math.floor((nowTick - receivedTick) / TICK_HZ))
  if (seconds < 45) return "just now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return "1 min ago"
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return `${days} d ago`
}

/** Game-time stamp for a message header: "Today, 09:41" style, without a wall clock. */
export function gameStamp(receivedTick: number): string {
  const totalMinutes = Math.floor(receivedTick / TICK_HZ / 60)
  const hours = Math.floor(totalMinutes / 60) % 24
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`
}
