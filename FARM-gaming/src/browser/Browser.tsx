import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu"
import { lazy, Suspense, useCallback, useMemo, useRef, useState, type FormEvent } from "react"
import { useApp, useDispatch, useWorld } from "../app/context.tsx"
import { faviconUrl, FAVICONS, siteFor } from "../sites/registry.ts"
import { ChromeProvider, type ChromeApi, type InfoBar } from "./chrome.tsx"
import {
  BackIcon,
  CloseIcon,
  ForwardIcon,
  HomeIcon,
  LockIcon,
  MenuIcon,
  PlusIcon,
  ReloadIcon,
  StopIcon,
  Throbber,
  TractorIcon,
} from "./icons.tsx"
import { MailNotifier } from "./MailNotifier.tsx"
import { ResetDialog } from "./ResetDialog.tsx"
import { activeTab, currentUrl, HOME_URL, type Tab } from "./state.ts"
import { ExtensionBoundary } from "./ExtensionBoundary.tsx"
import { TabView, type LoadState } from "./TabView.tsx"
import { parseUrl } from "./url.ts"
import { useIsPhone } from "./useMedia.ts"
import styles from "./Browser.module.css"

const FarmhandPanel = lazy(() => import("../farmhand/FarmhandPanel.tsx"))

const PAGE_INFO_URL = "http://pageinfo.wayfarer/"
// Omnivore's sign-in page lists every account on this computer.
const SWITCH_ACCOUNT_URL = "https://omnivore.com/login"

const BOOKMARKS = [
  { label: "Fetch!", url: "http://search.fetch.com/" },
  { label: "Omnivore", url: "http://omnivore.com/" },
  { label: "OmniMail", url: "http://mail.omnivore.com/" },
  { label: "Omnivore Bank", url: "https://bank.omnivore.com/" },
] as const

const tabTitle = (tab: Tab) => {
  const u = parseUrl(currentUrl(tab))
  return siteFor(u.host)?.name ?? (u.host || "New Tab")
}

const tabFavicon = (tab: Tab) => siteFor(parseUrl(currentUrl(tab)).host)?.favicon ?? FAVICONS.error

export function Browser() {
  const dispatch = useDispatch()
  const app = useApp()
  const browser = useWorld((w) => w.browser)
  const farmInstalled = useWorld((w) => w.profile?.farm?.installed ?? false)
  const isPhone = useIsPhone()
  const tab = activeTab(browser)
  const url = currentUrl(tab)
  const parsed = parseUrl(url)
  const [loads, setLoads] = useState<Record<number, LoadState>>({})
  const [reloadKeys, setReloadKeys] = useState<Record<number, number>>({})
  const [stopKeys, setStopKeys] = useState<Record<number, number>>({})
  const [infoBars, setInfoBars] = useState<readonly InfoBar[]>([])
  const [draft, setDraft] = useState<string | null>(null)
  const address = draft ?? url
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const addressRef = useRef<HTMLInputElement>(null)

  const onLoadState = useCallback((tabId: number, s: LoadState) => {
    setLoads((prev) => {
      const old = prev[tabId]
      if (
        old &&
        old.loading === s.loading &&
        old.status === s.status &&
        old.progress === s.progress
      )
        return prev
      return { ...prev, [tabId]: s }
    })
  }, [])

  const chrome = useMemo<ChromeApi>(
    () => ({
      showInfoBar: (bar) => setInfoBars((bars) => [...bars.filter((b) => b.id !== bar.id), bar]),
      dismissInfoBar: (id) => setInfoBars((bars) => bars.filter((b) => b.id !== id)),
    }),
    [],
  )

  const nav = (command: Parameters<typeof dispatch>[0]) => dispatch(command)
  const go = (delta: number) =>
    nav({ type: "browser", command: { type: "go", tabId: tab.id, delta } })
  const navigate = (to: string) =>
    nav({ type: "browser", command: { type: "navigate", tabId: tab.id, url: to } })
  const newTab = (to = HOME_URL) => nav({ type: "browser", command: { type: "openTab", url: to } })
  const closeTab = (id: number) =>
    nav({ type: "browser", command: { type: "closeTab", tabId: id } })
  const activate = (id: number) =>
    nav({ type: "browser", command: { type: "activateTab", tabId: id } })
  const togglePanel = () =>
    nav({
      type: "browser",
      command: { type: "setPanel", panel: browser.panel === "farmhand" ? "none" : "farmhand" },
    })
  const reload = () => {
    setReloadKeys((k) => ({ ...k, [tab.id]: (k[tab.id] ?? 0) + 1 }))
    void app.queryClient.invalidateQueries()
  }
  const stop = () => setStopKeys((k) => ({ ...k, [tab.id]: (k[tab.id] ?? 0) + 1 }))

  const submitAddress = (e: FormEvent) => {
    e.preventDefault()
    setDraft(null)
    addressRef.current?.blur()
    navigate(address)
  }

  const load = loads[tab.id]
  const loading = load?.loading ?? false
  const canBack = tab.index > 0
  const canForward = tab.index < tab.history.length - 1
  const panelOpen = browser.panel === "farmhand" && farmInstalled

  const addressBar = (
    <form className={styles.addressForm} onSubmit={submitAddress} aria-label="Address">
      <div className={styles.address} data-secure={parsed.secure || undefined}>
        <img
          className={styles.addressFavicon}
          src={faviconUrl(tabFavicon(tab))}
          alt=""
          width={16}
          height={16}
        />
        <input
          ref={addressRef}
          className={styles.addressInput}
          aria-label="Address"
          value={address}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => {
            setDraft(url)
            e.target.select()
          }}
          onBlur={() => setDraft(null)}
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          enterKeyHint="go"
        />
        {parsed.secure ? (
          <>
            <LockIcon className={styles.lock} />
            <span className="visually-hidden">Secure connection</span>
          </>
        ) : null}
      </div>
      {isPhone ? null : (
        <button type="submit" className={styles.goButton}>
          Go
        </button>
      )}
    </form>
  )

  const farmButton = farmInstalled ? (
    <button
      type="button"
      className={styles.toolButton}
      data-active={panelOpen || undefined}
      onClick={togglePanel}
      aria-label="FARMhand"
      aria-pressed={panelOpen}
      title="FARMhand"
    >
      <TractorIcon />
    </button>
  ) : null

  return (
    <ChromeProvider api={chrome}>
      <div className={styles.window} data-phone={isPhone || undefined}>
        {isPhone ? null : (
          <div className={styles.tabStrip} role="tablist" aria-label="Tabs">
            {browser.tabs.map((t) => (
              <div key={t.id} className={styles.tab} data-active={t.id === tab.id || undefined}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={t.id === tab.id}
                  className={styles.tabButton}
                  onClick={() => activate(t.id)}
                  onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
                >
                  {loads[t.id]?.loading ? (
                    <Throbber spinning className={styles.tabThrobber} />
                  ) : (
                    <img src={faviconUrl(tabFavicon(t))} alt="" width={16} height={16} />
                  )}
                  <span className={styles.tabLabel}>{tabTitle(t)}</span>
                </button>
                <button
                  type="button"
                  className={styles.tabClose}
                  onClick={() => closeTab(t.id)}
                  aria-label={`Close ${tabTitle(t)}`}
                >
                  <CloseIcon />
                </button>
              </div>
            ))}
            <button
              type="button"
              className={styles.newTab}
              onClick={() => newTab()}
              aria-label="New tab"
            >
              <PlusIcon />
            </button>
          </div>
        )}

        <div className={styles.toolbar}>
          <button
            type="button"
            className={styles.backButton}
            disabled={!canBack}
            onClick={() => go(-1)}
            aria-label="Back"
          >
            <BackIcon width={20} height={20} />
          </button>
          {isPhone ? null : (
            <>
              <button
                type="button"
                className={styles.toolButton}
                disabled={!canForward}
                onClick={() => go(1)}
                aria-label="Forward"
              >
                <ForwardIcon />
              </button>
              <button
                type="button"
                className={styles.toolButton}
                onClick={loading ? stop : reload}
                aria-label={loading ? "Stop" : "Reload"}
              >
                {loading ? <StopIcon /> : <ReloadIcon />}
              </button>
              <button
                type="button"
                className={styles.toolButton}
                onClick={() => navigate(HOME_URL)}
                aria-label="Home"
              >
                <HomeIcon />
              </button>
            </>
          )}
          {addressBar}
          {farmButton}
          {isPhone ? (
            <>
              <button
                type="button"
                className={styles.tabCount}
                onClick={() => setSwitcherOpen(true)}
                aria-label={`${browser.tabs.length} tabs`}
              >
                {browser.tabs.length}
              </button>
              <Menu>
                <MenuTrigger className={styles.toolButton} aria-label="Menu">
                  <MenuIcon />
                </MenuTrigger>
                <MenuContent className={styles.menu} sideOffset={4}>
                  <MenuItem
                    className={styles.menuItem}
                    disabled={!canForward}
                    onSelect={() => go(1)}
                  >
                    Forward
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={reload}>
                    Reload
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={() => navigate(HOME_URL)}>
                    Home
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={() => newTab()}>
                    New tab
                  </MenuItem>
                  <MenuSeparator className={styles.menuSeparator} />
                  {BOOKMARKS.map((b) => (
                    <MenuItem
                      key={b.url}
                      className={styles.menuItem}
                      onSelect={() => navigate(b.url)}
                    >
                      {b.label}
                    </MenuItem>
                  ))}
                  <MenuSeparator className={styles.menuSeparator} />
                  <MenuItem
                    className={styles.menuItem}
                    onSelect={() => navigate(SWITCH_ACCOUNT_URL)}
                  >
                    Switch Omnivore Account...
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={() => newTab(PAGE_INFO_URL)}>
                    Page Info
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={() => setResetOpen(true)}>
                    Clear Private Data...
                  </MenuItem>
                </MenuContent>
              </Menu>
            </>
          ) : (
            <>
              <Menu>
                <MenuTrigger className={styles.toolsButton}>Tools</MenuTrigger>
                <MenuContent className={styles.menu} sideOffset={4}>
                  <MenuItem
                    className={styles.menuItem}
                    onSelect={() => navigate(SWITCH_ACCOUNT_URL)}
                  >
                    Switch Omnivore Account...
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={() => newTab(PAGE_INFO_URL)}>
                    Page Info
                  </MenuItem>
                  <MenuItem className={styles.menuItem} onSelect={() => setResetOpen(true)}>
                    Clear Private Data...
                  </MenuItem>
                </MenuContent>
              </Menu>
              <Throbber spinning={loading} className={styles.throbber} />
            </>
          )}
        </div>

        {isPhone ? null : (
          <nav className={styles.bookmarks} aria-label="Bookmarks">
            {BOOKMARKS.map((b) => (
              <button
                key={b.url}
                type="button"
                className={styles.bookmark}
                onClick={() => navigate(b.url)}
              >
                <img
                  src={faviconUrl(siteFor(parseUrl(b.url).host)?.favicon ?? FAVICONS.error)}
                  alt=""
                  width={16}
                  height={16}
                />
                {b.label}
              </button>
            ))}
          </nav>
        )}

        {isPhone && loading ? <div className={styles.phoneProgress} aria-hidden /> : null}

        {infoBars.map((bar) => (
          <div key={bar.id} className={styles.infoBar} role="alert">
            <span className={styles.infoIcon} aria-hidden>
              i
            </span>
            <span className={styles.infoMessage}>{bar.message}</span>
            {bar.actions.map((a) => (
              <button key={a.label} type="button" className={styles.infoAction} onClick={a.run}>
                {a.label}
              </button>
            ))}
            <button
              type="button"
              className={styles.infoClose}
              onClick={() => chrome.dismissInfoBar(bar.id)}
              aria-label="Dismiss"
            >
              <CloseIcon />
            </button>
          </div>
        ))}

        <div className={styles.body} data-panel={panelOpen || undefined}>
          {/* The one <main>: whatever page the tab shows. Sites don't add their own. */}
          <main className={styles.viewport}>
            {browser.tabs.map((t) => (
              <div key={t.id} className={styles.tabPage} hidden={t.id !== tab.id}>
                <TabView
                  key={reloadKeys[t.id] ?? 0}
                  tabId={t.id}
                  url={currentUrl(t)}
                  stops={stopKeys[t.id] ?? 0}
                  onLoadState={onLoadState}
                />
              </div>
            ))}
          </main>
          {panelOpen ? (
            <ExtensionBoundary name="FARMhand" onClose={togglePanel}>
              <Suspense
                fallback={<aside className={styles.panelLoading}>Loading FARMhand...</aside>}
              >
                <FarmhandPanel onClose={togglePanel} phone={isPhone} />
              </Suspense>
            </ExtensionBoundary>
          ) : null}
        </div>

        {isPhone ? null : (
          <div className={styles.statusBar}>
            <span className={styles.statusText}>{load?.status ?? "Done"}</span>
            {load?.progress !== null && load?.progress !== undefined ? (
              <span className={styles.statusProgress} aria-hidden>
                <span style={{ width: `${Math.round(load.progress * 100)}%` }} />
              </span>
            ) : null}
            <MailNotifier panelOpen={panelOpen} />
            {parsed.secure ? (
              <span className={styles.statusSecure}>
                <LockIcon /> {parsed.host}
              </span>
            ) : null}
          </div>
        )}
        {isPhone ? <MailNotifier /> : null}

        <ResetDialog open={resetOpen} onOpenChange={setResetOpen} />

        {switcherOpen ? (
          <dialog
            ref={(el) => {
              if (el && !el.open) el.showModal()
            }}
            className={styles.switcher}
            aria-label="Tabs"
            onClose={() => setSwitcherOpen(false)}
          >
            <div className={styles.switcherHead}>
              <button
                type="button"
                className={styles.switcherAction}
                onClick={() => {
                  newTab()
                  setSwitcherOpen(false)
                }}
              >
                New tab
              </button>
              <button
                type="button"
                className={styles.switcherAction}
                onClick={() => setSwitcherOpen(false)}
              >
                Done
              </button>
            </div>
            <ul className={styles.switcherList}>
              {browser.tabs.map((t) => (
                <li
                  key={t.id}
                  className={styles.switcherItem}
                  data-active={t.id === tab.id || undefined}
                >
                  <button
                    type="button"
                    className={styles.switcherOpen}
                    onClick={() => {
                      activate(t.id)
                      setSwitcherOpen(false)
                    }}
                  >
                    <img src={faviconUrl(tabFavicon(t))} alt="" width={16} height={16} />
                    <span>
                      <b>{tabTitle(t)}</b>
                      <small>{currentUrl(t)}</small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.switcherClose}
                    onClick={() => closeTab(t.id)}
                    aria-label={`Close ${tabTitle(t)}`}
                  >
                    <CloseIcon />
                  </button>
                </li>
              ))}
            </ul>
          </dialog>
        ) : null}
      </div>
    </ChromeProvider>
  )
}
