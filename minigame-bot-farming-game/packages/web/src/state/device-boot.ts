import { createSignal } from "solid-js"

const BOOT_MS = 580
const [booting, setBooting] = createSignal<ReadonlySet<string>>(new Set<string>())
let seen: ReadonlySet<string> | null = null

export const bootingDevices = booting

/** Called once the first view exists so the starting fleet is never treated as new. */
export function primeDeviceBoot(ids: readonly string[]): void {
  if (seen !== null) return
  seen = new Set(ids)
}

/** A device id that shows up after priming was just purchased: power its screen on. */
export function syncDeviceBoot(ids: readonly string[]): void {
  if (seen === null) {
    primeDeviceBoot(ids)
    return
  }
  const fresh = ids.filter((id) => !seen!.has(id))
  seen = new Set(ids)
  if (fresh.length === 0) return
  setBooting((current) => new Set([...current, ...fresh]))
  for (const id of fresh) {
    setTimeout(() => {
      setBooting((current) => {
        if (!current.has(id)) return current
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }, BOOT_MS)
  }
}
