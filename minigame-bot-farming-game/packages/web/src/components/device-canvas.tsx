import { onSettled } from "solid-js"
import { onFrame } from "../state/game.ts"
import { drawFullScreen, registerThumb, setThumbVisible } from "../render/thumbs.ts"

export function DeviceCanvas(props: { deviceId: string; variant?: "thumb" | "full"; testid?: string; label?: string }) {
  let canvas: HTMLCanvasElement | undefined

  onSettled(() => {
    const element = canvas
    if (!element) return
    const variant = props.variant ?? "thumb"
    if (variant === "thumb") {
      const unregister = registerThumb(element, props.deviceId)
      let observer: IntersectionObserver | null = null
      if (typeof IntersectionObserver !== "undefined") {
        observer = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) setThumbVisible(element, entry.isIntersecting)
          },
          { rootMargin: "80px" },
        )
        observer.observe(element)
      }
      return () => {
        observer?.disconnect()
        unregister()
      }
    }

    let visible = true
    let observer: IntersectionObserver | null = null
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) visible = entry.isIntersecting
        },
        { rootMargin: "60px" },
      )
      observer.observe(element)
    }
    const off = onFrame(() => {
      if (visible && !document.hidden) drawFullScreen(element, props.deviceId)
    })
    return () => {
      off()
      observer?.disconnect()
    }
  })

  return (
    <canvas
      ref={(element) => {
        canvas = element
      }}
      class={["screen-canvas", props.variant === "full" ? "screen-full" : "screen-thumb"]}
      data-testid={props.testid}
      aria-label={props.label ?? `Live screen for ${props.deviceId}`}
    />
  )
}
