import { Show } from "solid-js"
import { Icon } from "../components/icons.tsx"
import {
  activePath,
  activeTarget,
  canBack,
  canForward,
  goBack,
  goForward,
  reload,
  setTabSwitcherOpen,
  tabs,
} from "./tabs.ts"
import { sites } from "../sites/registry.ts"
import { TabSwitcher } from "./tab-switcher.tsx"
import { BellButton } from "./bell.tsx"
import { BrowserMenu } from "./menu.tsx"

/** Mobile browsers put the address and the tab count at the bottom, within thumb reach. */
export function MobileBar() {
  const def = () => sites[activeTarget().site]
  const address = () => `${def().host}/${activePath()}`
  return (
    <>
      <nav class="mobile-bar" aria-label="Browser">
        <button class="mobile-btn" onClick={goBack} disabled={!canBack()} aria-label="Back" data-testid="back">
          <Icon name="back" size={18} />
        </button>
        <button
          class="mobile-btn"
          onClick={goForward}
          disabled={!canForward()}
          aria-label="Forward"
          data-testid="forward"
        >
          <Icon name="forward" size={18} />
        </button>
        <button class="mobile-address" onClick={reload} aria-label={`${address()} — reload`} data-testid="address-bar">
          <Show
            when={def().secure}
            fallback={
              <span class="address-insecure" data-testid="address-insecure">
                Not secure
              </span>
            }
          >
            <span class="address-lock" aria-label="Secure connection" data-testid="address-lock">
              <Icon name="lock" size={11} />
            </span>
          </Show>
          <span class="mobile-address-text">{address()}</span>
        </button>
        <BellButton />
        <BrowserMenu />
        <button
          class="mobile-btn tab-count"
          onClick={() => setTabSwitcherOpen(true)}
          aria-label={`${tabs().length} tabs`}
          data-testid="tab-count"
        >
          <span class="tab-count-box">{tabs().length}</span>
        </button>
      </nav>
      <TabSwitcher />
    </>
  )
}
