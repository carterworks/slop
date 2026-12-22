import {
  createContext,
  use,
  useCallback,
  useMemo,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react"
import { Router, type Navigator, type To } from "react-router"
import { useDispatch } from "../app/context.tsx"
import type { TabId } from "./state.ts"
import { formatUrl, parseUrl, type SimUrl } from "./url.ts"

export type TabNav = {
  readonly tabId: TabId
  readonly url: SimUrl
  /** Go to an absolute sim URL, or a path on the current host. */
  readonly open: (href: string, options?: { newTab?: boolean; replace?: boolean }) => void
  readonly setStatus: (text: string | null) => void
}

const TabContext = createContext<TabNav | null>(null)

export function useTab(): TabNav {
  const tab = use(TabContext)
  if (!tab) throw new Error("useTab must be used inside a browser tab")
  return tab
}

const toString = (to: To) =>
  typeof to === "string" ? to : `${to.pathname ?? ""}${to.search ?? ""}${to.hash ?? ""}`

export const resolveHref = (href: string, current: SimUrl): string => {
  if (/^[a-z]+:\/\//i.test(href)) return href
  if (href.startsWith("/")) return formatUrl({ ...current, ...splitPath(href) })
  if (href.startsWith("?")) return formatUrl({ ...current, search: href })
  const base = current.path.endsWith("/") ? current.path : current.path.replace(/[^/]*$/, "")
  return formatUrl({ ...current, ...splitPath(base + href) })
}

function splitPath(pathAndSearch: string) {
  const [path = "/", search = ""] = pathAndSearch.split(/(?=\?)/)
  return { path, search }
}

/**
 * Each tab renders its site inside a React Router whose history is the tab's
 * own history in the world store. Sites use <Link>, useNavigate and
 * useParams normally; cross-site links go through <SimLink> or `open`.
 */
export function TabRouter(props: {
  tabId: TabId
  url: string
  setStatus: (text: string | null) => void
  children: ReactNode
}) {
  const dispatch = useDispatch()
  const url = useMemo(() => parseUrl(props.url), [props.url])
  const { tabId, setStatus } = props

  const open = useCallback<TabNav["open"]>(
    (href, options) => {
      const target = resolveHref(href, url)
      if (options?.newTab) dispatch({ type: "browser", command: { type: "openTab", url: target } })
      else {
        dispatch({
          type: "browser",
          command: {
            type: "navigate",
            tabId,
            url: target,
            ...(options?.replace ? { replace: true } : {}),
          },
        })
      }
    },
    [dispatch, tabId, url],
  )

  const navigator = useMemo<Navigator>(
    () => ({
      createHref: (to) => resolveHref(toString(to), url),
      go: (delta) => dispatch({ type: "browser", command: { type: "go", tabId, delta } }),
      push: (to) => open(toString(to)),
      replace: (to) => open(toString(to), { replace: true }),
    }),
    [dispatch, open, tabId, url],
  )

  const tab = useMemo<TabNav>(
    () => ({ tabId, url, open, setStatus }),
    [tabId, url, open, setStatus],
  )

  return (
    <TabContext value={tab}>
      <Router
        location={{ pathname: url.path, search: url.search, hash: "", state: null, key: props.url }}
        navigator={navigator}
      >
        {props.children}
      </Router>
    </TabContext>
  )
}

type SimLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  readonly href: string
  readonly newTab?: boolean
}

/** A link to anywhere on the simulated internet. Shows its URL in the status bar on hover. */
export function SimLink({
  href,
  newTab,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  children,
  ...rest
}: SimLinkProps) {
  const tab = useTab()
  const target = resolveHref(href, tab.url)
  return (
    <a
      {...rest}
      href={target}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e)
        if (e.defaultPrevented) return
        e.preventDefault()
        tab.setStatus(null)
        tab.open(target, { newTab: newTab || e.ctrlKey || e.metaKey })
      }}
      // Middle-click fires auxclick, not click; left alone it opens the real URL in a real tab.
      onAuxClick={(e: MouseEvent<HTMLAnchorElement>) => {
        if (e.button !== 1) return
        e.preventDefault()
        tab.open(target, { newTab: true })
      }}
      onMouseEnter={(e) => {
        onMouseEnter?.(e)
        tab.setStatus(target)
      }}
      onMouseLeave={(e) => {
        onMouseLeave?.(e)
        tab.setStatus(null)
      }}
      onFocus={(e) => {
        onFocus?.(e)
        tab.setStatus(target)
      }}
      onBlur={(e) => {
        onBlur?.(e)
        tab.setStatus(null)
      }}
    >
      {children}
    </a>
  )
}
