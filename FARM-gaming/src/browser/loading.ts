/**
 * How a 2006 page load feels: a DNS lookup the first time you visit a host,
 * a TCP connect, the server thinking, then the page trickling in over a
 * connection measured in KB/s. All numbers are per host so a free .tk host
 * really is slower than Omnivore's data centers.
 */
export type HostSpeed = {
  /** Server think time range, ms. */
  readonly waitMs: readonly [number, number]
  /** Transfer rate, KB/s. 2006 broadband was ~100 KB/s; free hosts much less. */
  readonly kbps: number
  /** Typical page weight in KB (HTML + images + ads). */
  readonly pageKb: number
}

const DEFAULT: HostSpeed = { waitMs: [150, 600], kbps: 60, pageKb: 40 }

export const HOST_SPEED: Readonly<Record<string, HostSpeed>> = {
  "start.wayfarer": { waitMs: [0, 30], kbps: 2000, pageKb: 12 },
  "pageinfo.wayfarer": { waitMs: [0, 10], kbps: 2000, pageKb: 4 },
  "search.fetch.com": { waitMs: [80, 250], kbps: 120, pageKb: 22 },
  "omnivore.com": { waitMs: [80, 250], kbps: 140, pageKb: 45 },
  "mail.omnivore.com": { waitMs: [150, 450], kbps: 110, pageKb: 60 },
  "bank.omnivore.com": { waitMs: [400, 1100], kbps: 70, pageKb: 55 },
  "buxbonanza.biz": { waitMs: [250, 800], kbps: 60, pageKb: 140 },
  "b0tfarm.tk": { waitMs: [700, 1800], kbps: 18, pageKb: 35 },
  "downloadmoreram.biz": { waitMs: [500, 1400], kbps: 25, pageKb: 50 },
  "the.internet": { waitMs: [50, 200], kbps: 400, pageKb: 8 },
}

export const speedFor = (host: string): HostSpeed => HOST_SPEED[host] ?? DEFAULT

export type LoadPlan = {
  readonly dnsMs: number
  readonly connectMs: number
  readonly waitMs: number
  readonly transferMs: number
  readonly sizeKb: number
}

/**
 * The timeline for one navigation. `rand` returns numbers in [0, 1).
 * Same-host navigation reuses the connection (keep-alive) and skips DNS;
 * `scale` 0 makes every load instant (tests, `?fast`).
 */
export function planLoad(
  host: string,
  opts: {
    readonly knownHost: boolean
    readonly sameHost: boolean
    readonly scale: number
    readonly rand: () => number
  },
): LoadPlan {
  const s = speedFor(host)
  const between = ([lo, hi]: readonly [number, number]) => lo + opts.rand() * (hi - lo)
  const local = host.endsWith(".wayfarer")
  const dnsMs = opts.knownHost || local ? 0 : between([120, 450])
  const connectMs = opts.sameHost || local ? 0 : between([80, 300])
  const waitMs = between(s.waitMs) * (opts.sameHost ? 0.6 : 1)
  // Same-site pages share cached images and stylesheets, so they weigh less.
  const sizeKb = Math.round(s.pageKb * (opts.sameHost ? 0.45 : 1) * (0.8 + opts.rand() * 0.4))
  const transferMs = (sizeKb / s.kbps) * 1000
  const k = Math.max(0, opts.scale)
  return {
    dnsMs: dnsMs * k,
    connectMs: connectMs * k,
    waitMs: waitMs * k,
    transferMs: transferMs * k,
    sizeKb,
  }
}

export const totalMs = (p: LoadPlan) => p.dnsMs + p.connectMs + p.waitMs + p.transferMs

export type LoadPhase =
  | { readonly kind: "lookup" }
  | { readonly kind: "connect" }
  | { readonly kind: "wait" }
  | { readonly kind: "transfer"; readonly progress: number }
  | { readonly kind: "done" }

/** Where a load is `elapsed` ms after it started. */
export function phaseAt(plan: LoadPlan, elapsed: number): LoadPhase {
  let t = elapsed
  if ((t -= plan.dnsMs) < 0) return { kind: "lookup" }
  if ((t -= plan.connectMs) < 0) return { kind: "connect" }
  if ((t -= plan.waitMs) < 0) return { kind: "wait" }
  if (plan.transferMs > 0 && t < plan.transferMs) {
    // Data arrives in packet-sized lumps, not smoothly.
    const raw = t / plan.transferMs
    return { kind: "transfer", progress: Math.min(0.99, Math.floor(raw * 12) / 12 + 0.04) }
  }
  return { kind: "done" }
}

export function statusText(host: string, phase: LoadPhase, sizeKb: number): string | null {
  switch (phase.kind) {
    case "lookup":
      return `Looking up ${host}...`
    case "connect":
      return `Connecting to ${host}...`
    case "wait":
      return `Waiting for ${host}...`
    case "transfer":
      return `Transferring data from ${host}... (${Math.round(sizeKb * phase.progress)} KB of ${sizeKb} KB)`
    case "done":
      return null
  }
}
