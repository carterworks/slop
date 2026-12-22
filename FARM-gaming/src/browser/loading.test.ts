import { describe, expect, it } from "vitest"
import { phaseAt, planLoad, statusText, totalMs } from "./loading.ts"

const mid = () => 0.5

describe("page loading", () => {
  it("is slow on a free .tk host and fast on Omnivore", () => {
    const tk = planLoad("b0tfarm.tk", { knownHost: false, sameHost: false, scale: 1, rand: mid })
    const omni = planLoad("omnivore.com", {
      knownHost: false,
      sameHost: false,
      scale: 1,
      rand: mid,
    })
    expect(totalMs(tk)).toBeGreaterThan(2000)
    expect(totalMs(omni)).toBeLessThan(totalMs(tk))
  })

  it("skips DNS for known hosts and reuses the connection on the same site", () => {
    const p = planLoad("buxbonanza.biz", { knownHost: true, sameHost: true, scale: 1, rand: mid })
    expect(p.dnsMs).toBe(0)
    expect(p.connectMs).toBe(0)
    const first = planLoad("buxbonanza.biz", {
      knownHost: false,
      sameHost: false,
      scale: 1,
      rand: mid,
    })
    expect(totalMs(p)).toBeLessThan(totalMs(first))
  })

  it("is instant at scale 0", () => {
    expect(
      totalMs(planLoad("b0tfarm.tk", { knownHost: false, sameHost: false, scale: 0, rand: mid })),
    ).toBe(0)
  })

  it("walks through the phases in order and reports progress while transferring", () => {
    const p = planLoad("buxbonanza.biz", { knownHost: false, sameHost: false, scale: 1, rand: mid })
    expect(phaseAt(p, 0).kind).toBe("lookup")
    expect(phaseAt(p, p.dnsMs + 1).kind).toBe("connect")
    expect(phaseAt(p, p.dnsMs + p.connectMs + 1).kind).toBe("wait")
    const transferring = phaseAt(p, p.dnsMs + p.connectMs + p.waitMs + p.transferMs / 2)
    expect(transferring.kind).toBe("transfer")
    expect(statusText("buxbonanza.biz", transferring, p.sizeKb)).toMatch(/KB of/)
    expect(phaseAt(p, totalMs(p) + 1).kind).toBe("done")
  })
})
