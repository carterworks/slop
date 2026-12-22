import { For, Show } from "solid-js"
import { Drawer, DrawerBackdrop, DrawerContent, DrawerDescription, DrawerTitle } from "@ui-sdk/solid/drawer"
import { Icon } from "../components/icons.tsx"
import { sites } from "../sites/registry.ts"
import { activeTarget, closeTab, newTab, selectTab, setTabSwitcherOpen, tabSwitcherOpen, tabs } from "./tabs.ts"
import { tabTarget, type BrowserTab } from "./tabs-model.ts"

export function TabSwitcher() {
  return (
    <Drawer open={tabSwitcherOpen()} onOpenChange={setTabSwitcherOpen}>
      <DrawerBackdrop class="drawer-backdrop" />
      <DrawerContent class="tab-switcher" data-testid="tab-switcher">
        <DrawerTitle class="tab-switcher-title">Tabs</DrawerTitle>
        <DrawerDescription class="tab-switcher-hint">{tabs().length} open</DrawerDescription>
        <ul class="tab-switcher-list">
          <For each={tabs()} keyed={(tab) => tab.id}>
            {(tab) => <TabCard tab={tab()} />}
          </For>
        </ul>
        <button
          class="tab-switcher-new"
          onClick={() => {
            newTab()
            setTabSwitcherOpen(false)
          }}
          data-testid="tab-switcher-new"
        >
          <Icon name="plus" size={18} /> New tab
        </button>
      </DrawerContent>
    </Drawer>
  )
}

function TabCard(props: { tab: BrowserTab }) {
  const target = () => tabTarget(props.tab)
  const def = () => sites[target().site]
  const title = () => def().title(target().path ?? "")
  const current = () => activeTarget().site === target().site && (activeTarget().path ?? "") === (target().path ?? "")
  return (
    <li class="tab-card" data-active={current()}>
      <button
        class="tab-card-open"
        onClick={() => {
          selectTab(props.tab.id)
          setTabSwitcherOpen(false)
        }}
        data-testid="tab-card"
      >
        <span class="tab-card-favicon" aria-hidden="true">
          {def().favicon()}
        </span>
        <span class="tab-card-copy">
          <span class="tab-card-title">{title()}</span>
          <span class="tab-card-host">
            {def().host}
            {(target().path ?? "") === "" ? "" : `/${target().path}`}
          </span>
        </span>
      </button>
      <Show when={tabs().length > 1}>
        <button
          class="tab-card-close"
          onClick={() => closeTab(props.tab.id)}
          aria-label={`Close ${title()}`}
          data-testid="tab-card-close"
        >
          <Icon name="close" size={14} />
        </button>
      </Show>
    </li>
  )
}
