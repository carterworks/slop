import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"

export type StageInput = {
  /** True while a round is running and the stage is actually on screen. */
  readonly active: () => boolean
}

export const StageInputContext = createContext<StageInput>({ active: () => false })

const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.matches("input, textarea, select"))

/**
 * Keyboard shortcuts for the playfield. The handler returns true when it used
 * the key so the page doesn't also scroll on space.
 */
export function useGameKeys(onKey: (e: KeyboardEvent) => boolean) {
  const { active } = useContext(StageInputContext)
  const handler = useRef(onKey)
  useEffect(() => {
    handler.current = onKey
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || editable(e.target) || !active()) return
      if (handler.current(e)) e.preventDefault()
    }
    window.addEventListener("keydown", listener)
    return () => window.removeEventListener("keydown", listener)
  }, [active])
}

/**
 * Fires on pointerdown so taps register without the click delay, and on
 * keyboard activation (detail 0) so the buttons still work with Tab and Enter.
 */
export const press = (fn: () => void) => ({
  onPointerDown: (e: ReactPointerEvent) => {
    if (e.button === 0) fn()
  },
  onClick: (e: ReactMouseEvent) => {
    if (e.detail === 0) fn()
  },
})
