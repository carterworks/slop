import { createSignal, For, onSettled, Show } from "solid-js"
import type { SiteDef, SiteId, SiteProps } from "../../shell/types.ts"
import { searchQuery, searchTarget } from "../../router.ts"
import { Icon } from "../../components/icons.tsx"
import { view } from "../../state/game.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the site stylesheet; there is no value to bind.
import "./newtab.css"

const LABELS: Partial<Record<SiteId, string>> = {
  zoomail: "ZooMail",
  playcash: "PlayCash",
  bank: "Neighborly Bank",
  "autotap-shop": "AutoTap vendor",
  autotap: "AutoTap",
}

function labelFor(site: SiteId): string {
  return LABELS[site] ?? site
}

function clockNow(): Date {
  return new Date()
}

export const site: SiteDef = {
  id: "newtab",
  host: "newtab",
  title: (path) => {
    const query = searchQuery(path)
    if (query === null) return "New Tab"
    return query === "" ? "Search" : `Search: ${query.length > 28 ? `${query.slice(0, 27)}…` : query}`
  },
  secure: true,
  favicon: () => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" stroke-width="1.4" />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" />
    </svg>
  ),
  reachable: () => true,
  component: NewTab,
}

function NewTab(props: SiteProps) {
  const query = () => searchQuery(props.path)
  return (
    <main class="site-newtab">
      <Show when={query()} fallback={<StartPage navigate={props.navigate} faviconFor={props.faviconFor} />}>
        {(value) => <SearchResults query={value()} navigate={props.navigate} />}
      </Show>
    </main>
  )
}

function StartPage(props: { navigate: SiteProps["navigate"]; faviconFor: SiteProps["faviconFor"] }) {
  const [now, setNow] = createSignal(clockNow())
  const [typing, setTyping] = createSignal("")

  onSettled(() => {
    const timer = setInterval(() => {
      // A start page does not need sub-minute precision, but a minute flip should feel live.
      if (document.visibilityState !== "hidden") setNow(clockNow())
    }, 1000)
    return () => clearInterval(timer)
  })

  const time = () => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(now())
  const day = () => new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(now())
  const unread = () => view()?.unread ?? 0

  return (
    <div class="newtab-stage">
      <section class="newtab-clock" aria-label="Current time">
        <div class="newtab-time" data-testid="newtab-clock">
          {time()}
        </div>
        <div class="newtab-date">{day()}</div>
      </section>

      <form
        class="newtab-search"
        onSubmit={(event) => {
          event.preventDefault()
          props.navigate(searchTarget(typing().trim()))
        }}
      >
        <span class="newtab-search-icon" aria-hidden="true">
          <Icon name="search" size={18} />
        </span>
        <input
          class="newtab-search-input"
          type="search"
          placeholder="Search the web"
          aria-label="Search the web"
          autocomplete="off"
          data-testid="newtab-search"
          value={typing()}
          onInput={(event) => setTyping(event.currentTarget.value)}
        />
        <button class="newtab-search-go" type="submit" aria-label="Search" data-testid="newtab-search-go">
          <Icon name="forward" size={16} />
        </button>
      </form>

      <Show when={unread() > 0}>
        <button
          class="newtab-unread"
          data-testid="newtab-unread"
          onClick={() => props.navigate({ site: "zoomail", path: "inbox" })}
        >
          <span class="newtab-unread-dot" aria-hidden="true" />
          {unread()} new message{unread() === 1 ? "" : "s"} in ZooMail
        </button>
      </Show>

      <nav class="newtab-bookmarks" aria-label="Bookmarks" data-testid="newtab-bookmarks">
        <For each={view()?.bookmarks ?? []} keyed={(id) => id}>
          {(id) => (
            <button
              class="newtab-bookmark"
              onClick={() => props.navigate({ site: id() })}
              data-testid={`bookmark-${id()}`}
            >
              <span class="newtab-bookmark-icon" aria-hidden="true">
                {props.faviconFor(id())}
              </span>
              <span class="newtab-bookmark-label">{labelFor(id())}</span>
            </button>
          )}
        </For>
        <Show when={(view()?.bookmarks.length ?? 0) === 0}>
          <p class="newtab-empty">No bookmarks yet. Sites appear here as you find them.</p>
        </Show>
      </nav>

      <p class="newtab-footnote">A browser with six websites and no opinions.</p>
    </div>
  )
}

function SearchResults(props: { query: string; navigate: (target: { site: SiteId; path?: string }) => void }) {
  const shown = () => (props.query === "" ? "(nothing)" : `"${props.query}"`)
  return (
    <div class="newtab-results" data-testid="newtab-results">
      <header class="newtab-results-head">
        <button class="newtab-back" onClick={() => props.navigate({ site: "newtab" })} aria-label="Back to New Tab">
          <Icon name="back" size={16} /> New Tab
        </button>
        <form
          class="newtab-search newtab-search-inline"
          onSubmit={(event) => {
            event.preventDefault()
            const input = event.currentTarget.querySelector("input")
            props.navigate(searchTarget(input?.value.trim() ?? ""))
          }}
        >
          <span class="newtab-search-icon" aria-hidden="true">
            <Icon name="search" size={17} />
          </span>
          <input
            class="newtab-search-input"
            type="search"
            aria-label="Search the web"
            autocomplete="off"
            value={props.query}
            data-testid="newtab-search"
          />
        </form>
      </header>

      <div class="newtab-noresults">
        <p class="newtab-noresults-line">No results for {shown()}.</p>
        <h1>Try being more specific.</h1>
        <p class="newtab-noresults-note">
          You searched for {shown()}. We looked. There are six websites here and none of them are that.
        </p>
        <ul class="newtab-noresults-list">
          <li>Check the spelling. Or don’t. It won’t help.</li>
          <li>Try a narrower query, like “free money” or “play games for cash”.</li>
          <li>Or open one of the bookmarks on the start page.</li>
        </ul>
        <button class="newtab-cta" onClick={() => props.navigate({ site: "newtab" })} data-testid="newtab-home">
          Back to New Tab
        </button>
      </div>
    </div>
  )
}
