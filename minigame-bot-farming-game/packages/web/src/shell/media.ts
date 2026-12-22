import { createSignal, onCleanup } from "solid-js"

/** Reactive `matchMedia`; browser chrome switches layout at the CSS breakpoint. */
export function createMediaQuery(query: string): () => boolean {
  const media = typeof matchMedia === "function" ? matchMedia(query) : null
  const [matches, setMatches] = createSignal(media?.matches ?? false)
  if (media !== null) {
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches)
    media.addEventListener("change", onChange)
    onCleanup(() => media.removeEventListener("change", onChange))
  }
  return matches
}

export const MOBILE_QUERY = "(max-width: 759px)"
