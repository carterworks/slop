import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react"

type Point = { x: number; y: number }
type Size = { width: number; height: number }

const KEY_STEP = 15

export function clampToViewport(pos: Point, size: Size, viewport: Size): Point {
  return {
    x: Math.max(0, Math.min(pos.x, viewport.width - size.width)),
    y: Math.max(0, Math.min(pos.y, viewport.height - size.height)),
  }
}

/**
 * Drags a `position: fixed` window by its title bar, and by arrow keys on a
 * handle button. Until the first move the window keeps its stylesheet
 * position; after that it's placed at an explicit, viewport-clamped spot.
 */
export function useWindowDrag<T extends HTMLElement>() {
  const node = useRef<T | null>(null)
  const ref = useCallback((el: T | null) => {
    node.current = el
  }, [])
  const [pos, setPos] = useState<Point | null>(null)
  const grab = useRef<Point | null>(null)

  const moveTo = useCallback((next: Point) => {
    const el = node.current
    if (!el) return
    setPos(
      clampToViewport(
        next,
        { width: el.offsetWidth, height: el.offsetHeight },
        { width: innerWidth, height: innerHeight },
      ),
    )
  }, [])

  const current = () => offsetOf(node.current)

  useEffect(() => {
    if (!pos) return
    const refit = () => moveTo(offsetOf(node.current))
    addEventListener("resize", refit)
    return () => removeEventListener("resize", refit)
  }, [pos, moveTo])

  const barProps = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || (e.target as Element).closest("button, a, input")) return
      const at = current()
      grab.current = { x: e.clientX - at.x, y: e.clientY - at.y }
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Synthetic pointers (tests) aren't active, so they can't be captured.
      }
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!grab.current) return
      moveTo({ x: e.clientX - grab.current.x, y: e.clientY - grab.current.y })
    },
    onPointerUp() {
      grab.current = null
    },
    onLostPointerCapture() {
      grab.current = null
    },
  }

  const handleProps = {
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      const d = ARROWS[e.key]
      if (!d) return
      e.preventDefault()
      const at = current()
      moveTo({ x: at.x + d.x * KEY_STEP, y: at.y + d.y * KEY_STEP })
    },
  }

  // The stylesheet centers the window with inset + auto margins; an explicit spot needs both cleared.
  const style = pos
    ? ({ left: pos.x, top: pos.y, right: "auto", bottom: "auto", margin: 0 } as const)
    : undefined

  return { ref, style, barProps, handleProps }
}

// offsetLeft/Top ignore transforms, so an entry scale animation can't skew the grab point.
function offsetOf(el: HTMLElement | null): Point {
  return { x: el?.offsetLeft ?? 0, y: el?.offsetTop ?? 0 }
}

const ARROWS: Record<string, Point | undefined> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}
