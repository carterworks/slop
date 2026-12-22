import { createSignal, Show } from "solid-js"
import { Icon } from "../components/icons.tsx"
import { formatAddress, parseAddress, searchTarget } from "../router.ts"
import { sites } from "../sites/registry.ts"
import { activePath, activeTarget, canBack, canForward, goBack, goForward, navigate, reload } from "./tabs.ts"
import { BellButton } from "./bell.tsx"
import { ExtensionButton } from "./ext-popover.tsx"
import { BrowserMenu } from "./menu.tsx"

const hosts = Object.fromEntries(Object.entries(sites).map(([id, def]) => [id, def.host])) as Record<
  keyof typeof sites,
  string
>

export function AddressRow() {
  return (
    <div class="address-row">
      <div class="nav-group">
        <button
          class="chrome-btn"
          onClick={goBack}
          disabled={!canBack()}
          aria-label="Back"
          title="Back"
          data-testid="back"
        >
          <Icon name="back" size={16} />
        </button>
        <button
          class="chrome-btn"
          onClick={goForward}
          disabled={!canForward()}
          aria-label="Forward"
          title="Forward"
          data-testid="forward"
        >
          <Icon name="forward" size={16} />
        </button>
        <button class="chrome-btn" onClick={reload} aria-label="Reload" title="Reload" data-testid="reload">
          <Icon name="refresh" size={15} />
        </button>
      </div>
      <AddressBar />
      <div class="toolbar-actions">
        <ExtensionButton />
        <BellButton />
        <BrowserMenu />
      </div>
    </div>
  )
}

export function AddressBar(props: { compact?: boolean }) {
  const def = () => sites[activeTarget().site]
  const address = () => formatAddress(def().host, activePath())
  // The draft only exists while the player is typing, so a navigation elsewhere always wins.
  const [draft, setDraft] = createSignal<string | null>(null)
  let input: HTMLInputElement | undefined

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    const parsed = parseAddress(draft() ?? address(), hosts)
    setDraft(null)
    input?.blur()
    if (parsed.kind === "site") navigate(parsed.target)
    else navigate(searchTarget(parsed.query))
  }

  return (
    <form class="address-pill" data-compact={props.compact} onSubmit={submit}>
      <Show
        when={def().secure}
        fallback={
          <span class="address-insecure" data-testid="address-insecure">
            Not secure
          </span>
        }
      >
        <span class="address-lock" aria-label="Secure connection" data-testid="address-lock">
          <Icon name="lock" size={12} />
        </span>
      </Show>
      <input
        ref={(element) => {
          input = element
        }}
        class="address-input"
        type="text"
        inputmode="url"
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        aria-label="Address"
        data-testid="address-bar"
        value={draft() ?? address()}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onFocus={(event) => {
          setDraft(address())
          queueMicrotask(() => event.currentTarget.select())
        }}
        onBlur={() => setDraft(null)}
      />
    </form>
  )
}
