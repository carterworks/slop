import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEBUG_KEY, debugEnabled, disableDebug } from "./flag.ts"

function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, v),
  }
}

const at = (search: string) => ({ search, pathname: "/", hash: "" }) as Location

describe("debugEnabled", () => {
  let storage: Storage
  beforeEach(() => {
    storage = memoryStorage()
    vi.stubGlobal("history", { replaceState: vi.fn<History["replaceState"]>() })
  })

  it("is off by default in production builds", () => {
    expect(debugEnabled(at(""), storage, false)).toBe(false)
  })

  it("is on by default in dev builds", () => {
    expect(debugEnabled(at(""), storage, true)).toBe(true)
  })

  it("?debug=1 turns it on and remembers it", () => {
    expect(debugEnabled(at("?debug=1"), storage, false)).toBe(true)
    expect(debugEnabled(at(""), storage, false)).toBe(true)
  })

  it("?debug=0 turns it off and remembers it, even in dev builds", () => {
    expect(debugEnabled(at("?debug=0"), storage, true)).toBe(false)
    expect(debugEnabled(at(""), storage, true)).toBe(false)
  })

  it("disableDebug keeps it off in dev builds", () => {
    disableDebug(storage)
    expect(storage.getItem(DEBUG_KEY)).toBe("0")
    expect(debugEnabled(at(""), storage, true)).toBe(false)
  })
})
