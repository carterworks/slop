import { createSignal, Show, type Component } from "solid-js"
import { dynamicComponent } from "solid-js"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/solid/popover"
import { Icon } from "../components/icons.tsx"
import { formatMoney } from "../format.ts"
import { view } from "../state/game.ts"
import { openTab } from "./tabs.ts"

type AnyPopup = Component<{ onOpen?: () => void }>

/** Another workstream owns the AutoTap popup; the shell only mounts it when it exists. */
const popupModules = import.meta.glob("../sites/autotap/popup.tsx")

function pickPopup(module: Record<string, unknown>): AnyPopup | null {
  for (const key of ["AutoTapPopup", "default", "Popup", "popup"]) {
    const candidate = module[key]
    if (typeof candidate === "function") return candidate as AnyPopup
  }
  return null
}

const [popup, setPopup] = createSignal<AnyPopup | null>(null)
const loadPopup = popupModules["../sites/autotap/popup.tsx"]
if (loadPopup !== undefined) {
  void loadPopup()
    .then((module) => setPopup(() => pickPopup(module as Record<string, unknown>)))
    .catch(() => setPopup(() => null))
}

export function ExtensionButton() {
  const installed = () => view()?.account.extension === true
  const Popup = dynamicComponent(() => popup())
  return (
    <Show when={installed()}>
      <Popover>
        <PopoverTrigger
          class="chrome-btn ext-trigger"
          aria-label="AutoTap Pro"
          title="AutoTap Pro"
          data-testid="toolbar-ext"
        >
          <Icon name="puzzle" size={17} />
          <span class="ext-dot" aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent class="browser-popover ext-panel" side="bottom" align="end" sideOffset={8}>
          <Show when={popup()} fallback={<ExtensionFallback />}>
            <Popup onOpen={() => openTab({ site: "autotap" })} />
          </Show>
        </PopoverContent>
      </Popover>
    </Show>
  )
}

function ExtensionFallback() {
  const instances = () => Math.max(0, (view()?.devices.length ?? 0) - 1)
  return (
    <div class="ext-fallback">
      <PopoverTitle class="browser-popover-title">
        <span class="ext-fallback-mark" aria-hidden="true">
          <Icon name="puzzle" size={14} />
        </span>
        AutoTap Pro
      </PopoverTitle>
      <p class="ext-fallback-status">
        {instances() === 0
          ? "No instances running."
          : `${instances()} instance${instances() === 1 ? "" : "s"} running.`}{" "}
        {formatMoney(view()?.earningsPerMinute ?? 0)}/min
      </p>
      <p class="ext-fallback-note">Can read and change all your data on all websites. Pretending to be you.</p>
      <button
        class="btn btn-primary ext-fallback-open"
        onClick={() => openTab({ site: "autotap" })}
        data-testid="ext-open"
      >
        Open AutoTap
      </button>
    </div>
  )
}
