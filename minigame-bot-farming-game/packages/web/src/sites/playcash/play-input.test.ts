import { describe, expect, it } from "vitest"
import { buttonAt, buttonForKey, createPlayInput } from "./play-input.ts"

const setup = () => {
  const sent: { readonly button: string; readonly down: boolean }[] = []
  const input = createPlayInput((button, down) => sent.push({ button, down }))
  return { input, sent }
}

describe("play input", () => {
  it("keeps one finger's button held when another finger lifts", () => {
    const { input, sent } = setup()
    input.pointerDown(1, "left")
    input.pointerDown(2, "right")
    expect(sent).toEqual([
      { button: "left", down: true },
      { button: "right", down: true },
    ])

    input.pointerUp(2)
    expect(sent.at(-1)).toEqual({ button: "right", down: false })
    expect(input.held()).toEqual(["left"])

    input.pointerUp(1)
    expect(sent.at(-1)).toEqual({ button: "left", down: false })
    expect(input.held()).toEqual([])
  })

  it("releases a shared button only after the last finger leaves it", () => {
    const { input, sent } = setup()
    input.pointerDown(1, "left")
    input.pointerDown(2, "left")
    expect(sent).toEqual([{ button: "left", down: true }])
    input.pointerUp(1)
    expect(sent).toHaveLength(1)
    input.pointerUp(2)
    expect(sent).toEqual([
      { button: "left", down: true },
      { button: "left", down: false },
    ])
  })

  it("tracks keyboard holds by code so a game change still releases them", () => {
    const { input, sent } = setup()
    input.keyDown("ArrowLeft", "left")
    input.keyDown("ArrowLeft", "left")
    expect(sent).toEqual([{ button: "left", down: true }])
    // The page may now map ArrowLeft to a different button (a game was switched while held).
    input.keyUp("ArrowLeft")
    expect(sent).toEqual([
      { button: "left", down: true },
      { button: "left", down: false },
    ])
  })

  it("does not release a key-held button when a pointer on it lifts", () => {
    const { input, sent } = setup()
    input.keyDown("Space", "tap")
    input.pointerDown(1, "tap")
    input.pointerUp(1)
    expect(input.held()).toEqual(["tap"])
    input.keyUp("Space")
    expect(input.held()).toEqual([])
    expect(sent.filter((event) => !event.down)).toHaveLength(1)
  })

  it("swaps the button when a finger slides to the other half", () => {
    const { input, sent } = setup()
    input.pointerDown(1, "left")
    input.pointerMove(1, "right")
    expect(sent).toEqual([
      { button: "left", down: true },
      { button: "left", down: false },
      { button: "right", down: true },
    ])
    input.pointerUp(1)
    expect(input.held()).toEqual([])
  })

  it("releases everything once on blur, visibility loss or lost capture", () => {
    const { input, sent } = setup()
    input.pointerDown(1, "left")
    input.keyDown("Space", "tap")
    input.releaseAll()
    expect(sent.filter((event) => event.down)).toHaveLength(2)
    expect(sent.filter((event) => !event.down)).toHaveLength(2)
    expect(input.held()).toEqual([])
    input.pointerUp(1)
    input.keyUp("Space")
    expect(sent).toHaveLength(4)
  })
})

describe("button mapping", () => {
  it("maps keys and halves to the game's buttons", () => {
    expect(buttonForKey("Space", ["tap"])).toBe("tap")
    expect(buttonForKey("ArrowLeft", ["left", "right"])).toBe("left")
    expect(buttonForKey("KeyD", ["left", "right"])).toBe("right")
    expect(buttonForKey("ArrowLeft", ["tap"])).toBe("tap")
    expect(buttonForKey("KeyZ", ["tap"])).toBeNull()
    expect(buttonAt(10, { left: 0, width: 100 }, ["left", "right"])).toBe("left")
    expect(buttonAt(90, { left: 0, width: 100 }, ["left", "right"])).toBe("right")
    expect(buttonAt(90, { left: 0, width: 100 }, ["tap"])).toBe("tap")
  })
})
