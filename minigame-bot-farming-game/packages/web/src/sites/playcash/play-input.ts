/**
 * Manual input for the phone: several fingers may hold different buttons at once, and keyboard
 * holds are tracked per physical key so a game switch cannot leave a button stuck down.
 */
export interface PlayInput {
  pointerDown(pointerId: number, button: string | null): void
  pointerMove(pointerId: number, button: string | null): void
  pointerUp(pointerId: number): void
  keyDown(code: string, button: string | null): boolean
  /** Returns whether this key was actually held. */
  keyUp(code: string): boolean
  releaseAll(): void
  held(): readonly string[]
}

export function createPlayInput(send: (button: string, down: boolean) => void): PlayInput {
  const pointers = new Map<number, string>()
  const keys = new Map<string, string>()

  const holding = (button: string): boolean =>
    [...pointers.values()].includes(button) || [...keys.values()].includes(button)

  const releaseIfUnheld = (button: string): void => {
    if (!holding(button)) send(button, false)
  }

  return {
    pointerDown(pointerId, button) {
      if (button === null) return
      const previous = pointers.get(pointerId)
      if (previous === button) return
      const already = holding(button)
      pointers.set(pointerId, button)
      if (previous !== undefined) releaseIfUnheld(previous)
      if (!already) send(button, true)
    },
    pointerMove(pointerId, button) {
      if (button === null) return
      const previous = pointers.get(pointerId)
      if (previous === undefined || previous === button) return
      const already = holding(button)
      pointers.set(pointerId, button)
      releaseIfUnheld(previous)
      if (!already) send(button, true)
    },
    pointerUp(pointerId) {
      const button = pointers.get(pointerId)
      if (button === undefined) return
      pointers.delete(pointerId)
      releaseIfUnheld(button)
    },
    keyDown(code, button) {
      if (button === null || keys.has(code)) return false
      const already = holding(button)
      keys.set(code, button)
      if (!already) send(button, true)
      return true
    },
    keyUp(code) {
      const button = keys.get(code)
      if (button === undefined) return false
      keys.delete(code)
      releaseIfUnheld(button)
      return true
    },
    releaseAll() {
      const buttons = new Set([...pointers.values(), ...keys.values()])
      pointers.clear()
      keys.clear()
      for (const button of buttons) send(button, false)
    },
    held() {
      return [...new Set([...pointers.values(), ...keys.values()])]
    },
  }
}

export function buttonForKey(code: string, buttons: readonly string[]): string | null {
  if (code === "Space" || code === "ArrowUp" || code === "KeyW") return buttons[0] ?? null
  if (code === "ArrowLeft" || code === "KeyA") return buttons.includes("left") ? "left" : (buttons[0] ?? null)
  if (code === "ArrowRight" || code === "KeyD") return buttons.includes("right") ? "right" : (buttons[0] ?? null)
  return null
}

export function buttonAt(
  clientX: number,
  rect: { readonly left: number; readonly width: number },
  buttons: readonly string[],
): string | null {
  if (!buttons.includes("left") && !buttons.includes("right")) return buttons[0] ?? null
  return clientX - rect.left < rect.width / 2 ? "left" : "right"
}
