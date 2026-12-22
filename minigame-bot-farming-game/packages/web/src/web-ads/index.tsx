import { createMemo, createSignal, Show } from "solid-js"
import { bannerClassName, bannerCopy, type BannerSize, type BannerTheme } from "./copy.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./web-ads.css"

export type { BannerSize, BannerTheme } from "./copy.ts"

export interface BannerAdProps {
  readonly size: BannerSize
  readonly seed: number
  readonly theme: BannerTheme
}

const GLYPH: Record<string, string> = {
  burst: "★",
  warning: "!",
  coin: "$",
  cross: "✚",
  heart: "♥",
  arrow: "»",
}

const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * A fake ad for a fake service. Deterministic per seed; the close × sometimes relocates
 * instead of closing, because the internet of 2008 was like that.
 */
export function BannerAd(props: BannerAdProps) {
  const copy = createMemo(() => bannerCopy(props.seed, props.theme))
  const [closed, setClosed] = createSignal(false)
  const [jump, setJump] = createSignal(0)
  const [escapes, setEscapes] = createSignal(0)

  const close = () => {
    if (props.seed % 3 === 0 || reducedMotion() || escapes() >= 2) {
      setClosed(true)
      return
    }
    setEscapes((count) => count + 1)
    setJump((count) => count + 1)
  }

  return (
    <aside
      class={`${bannerClassName(props.size, props.theme, copy().palette)} banner-jump-${jump()}`}
      aria-label="Advertisement"
      data-banner-size={props.size}
      data-banner-theme={props.theme}
      data-seed={props.seed}
      data-closed={closed() ? "true" : undefined}
    >
      <span class="banner-tag">Ad</span>
      <Show
        when={!closed()}
        fallback={<p class="banner-closed">Advertisement closed. It will be back before you know it.</p>}
      >
        <span class={`banner-badge banner-badge-${copy().badge}`} aria-hidden="true">
          {GLYPH[copy().badge] ?? "★"}
        </span>
        <div class="banner-copy">
          <strong class={["banner-headline", copy().blink ? "banner-blink" : ""]}>{copy().headline}</strong>
          <span class="banner-sub" data-marquee={copy().marquee ? "true" : undefined}>
            <span class="banner-sub-track">
              <span>{copy().sub}</span>
              {copy().marquee ? <span aria-hidden="true">{copy().sub}</span> : null}
            </span>
          </span>
          <span class="banner-brand">{copy().brand}</span>
          <span class="banner-stars" aria-hidden="true">
            ★★★★★
          </span>
        </div>
        <span class="banner-cta" aria-hidden="true">
          {copy().cta}
        </span>
        <button type="button" class="banner-close" aria-label="Close ad" title="Close ad" onClick={close}>
          ×
        </button>
      </Show>
    </aside>
  )
}
