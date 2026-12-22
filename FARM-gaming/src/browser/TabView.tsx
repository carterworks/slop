import {
  createContext,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react"
import { useApp, useWorld } from "../app/context.tsx"
import { siteFor } from "../sites/registry.ts"
import { phaseAt, planLoad, statusText, type LoadPhase } from "./loading.ts"
import { NotFoundPage } from "./NotFoundPage.tsx"
import { TabRouter } from "./nav.tsx"
import { parseUrl } from "./url.ts"
import styles from "./Browser.module.css"

export type LoadState = {
  readonly loading: boolean
  readonly status: string | null
  /** 0..1 while transferring, null otherwise. */
  readonly progress: number | null
}

/** Hosts already resolved this session: the DNS lookup only happens once per host. */
const knownHosts = new Set<string>()

const TICK_MS = 70

/** True once the page this component is on has finished loading. Ads and images wait for it. */
const PageLoadedContext = createContext(true)
export const usePageLoaded = () => use(PageLoadedContext)

/**
 * One tab's page, loaded like it's 2006: while the browser looks up the host,
 * connects and waits, the old page stays up; then the new page paints in top
 * to bottom as its kilobytes arrive. `?fast` (latencyScale 0) makes it instant.
 */
export function TabView(props: {
  tabId: number
  url: string
  /** Bumped by the Stop button. */
  stops: number
  onLoadState: (tabId: number, s: LoadState) => void
}) {
  const { latencyScale } = useApp()
  const comicSans = useWorld((w) => w.profile?.admin.comicSans ?? false)
  const { tabId, url, onLoadState } = props
  const [shown, setShown] = useState(url)
  const [phase, setPhase] = useState<LoadPhase>({ kind: "lookup" })
  const [hover, setHover] = useState<string | null>(null)
  const shownRef = useRef(url)
  const loadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const report = useRef(onLoadState)
  useEffect(() => {
    report.current = onLoadState
  })

  useEffect(() => {
    const host = parseUrl(url).host
    const plan = planLoad(host, {
      knownHost: knownHosts.has(host),
      sameHost: parseUrl(shownRef.current).host === host && shownRef.current !== url,
      scale: latencyScale,
      rand: Math.random,
    })
    knownHosts.add(host)
    const start = performance.now()
    const step = () => {
      const p = phaseAt(plan, performance.now() - start)
      if (p.kind === "transfer" || p.kind === "done") {
        shownRef.current = url
        setShown(url)
      }
      setPhase(p)
      report.current(tabId, {
        loading: p.kind !== "done",
        status: statusText(host, p, plan.sizeKb),
        progress: p.kind === "transfer" ? p.progress : null,
      })
      if (p.kind !== "done") loadTimer.current = setTimeout(step, TICK_MS)
    }
    loadTimer.current = setTimeout(step, 0)
    return () => clearTimeout(loadTimer.current)
  }, [url, latencyScale, tabId])

  // Stop keeps whatever the tab is showing: the old page if the new one hadn't started arriving.
  const stopsSeen = useRef(props.stops)
  useEffect(() => {
    if (props.stops === stopsSeen.current) return
    stopsSeen.current = props.stops
    clearTimeout(loadTimer.current)
    setPhase({ kind: "done" })
  }, [props.stops])

  useEffect(() => {
    if (phase.kind === "done")
      report.current(tabId, { loading: false, status: hover, progress: null })
  }, [phase.kind, hover, tabId])

  const host = parseUrl(shown).host
  const site = siteFor(host)
  // Only the page being loaded is painted progressively; an old page waiting to be replaced stays whole.
  const painting = shown === url && phase.kind !== "done"
  const paint = phase.kind === "transfer" ? phase.progress : 0
  return (
    <TabRouter tabId={tabId} url={shown} setStatus={setHover}>
      <PageLoadedContext value={!painting}>
        <div
          className={styles.page}
          data-host={host}
          data-comic={comicSans || undefined}
          data-painting={painting || undefined}
          style={{ "--paint": `${Math.round(paint * 100)}%` } as CSSProperties}
        >
          {site ? (
            <Suspense fallback={<div className={styles.pageLoading} />}>
              <site.Component />
            </Suspense>
          ) : (
            <NotFoundPage host={host} />
          )}
        </div>
      </PageLoadedContext>
    </TabRouter>
  )
}
