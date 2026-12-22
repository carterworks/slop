import { For, Show } from "solid-js"
import { Icon } from "../components/icons.tsx"
import { sites } from "../sites/registry.ts"
import { activeTarget, closeTab, newTab, selectTab, tabs } from "./tabs.ts"
import { tabTarget, type BrowserTab } from "./tabs-model.ts"

export function TabStrip() {
  return (
    <div class="tab-strip">
      <div class="browser-tabs" role="tablist" aria-label="Open tabs" data-testid="tabs">
        <For each={tabs()} keyed={(tab) => tab.id}>
          {(tab) => <TabChip tab={tab()} />}
        </For>
      </div>
      <button class="chrome-btn tab-new" onClick={newTab} aria-label="New tab" title="New tab" data-testid="new-tab">
        <Icon name="plus" size={16} />
      </button>
    </div>
  )
}

function TabChip(props: { tab: BrowserTab }) {
  const target = () => tabTarget(props.tab)
  const def = () => sites[target().site]
  const title = () => def().title(target().path ?? "")
  const active = () => activeTarget().site === target().site && (activeTarget().path ?? "") === (target().path ?? "")

  return (
    <div class="tab-chip" data-active={active()} role="presentation">
      <button
        class="tab-select"
        role="tab"
        aria-selected={active() ? "true" : "false"}
        onClick={() => selectTab(props.tab.id)}
        data-testid="tab"
        data-site={target().site}
      >
        <span class="tab-favicon" aria-hidden="true">
          {def().favicon()}
        </span>
        <span class="tab-title">{title()}</span>
      </button>
      <Show when={tabs().length > 1}>
        <button
          class="tab-close"
          onClick={() => closeTab(props.tab.id)}
          aria-label={`Close ${title()}`}
          data-testid="tab-close"
        >
          <Icon name="close" size={12} />
        </button>
      </Show>
    </div>
  )
}
