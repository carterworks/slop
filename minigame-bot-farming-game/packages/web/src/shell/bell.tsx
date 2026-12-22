import { For, Show } from "solid-js"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/solid/popover"
import { Icon } from "../components/icons.tsx"
import { view } from "../state/game.ts"
import { notifications, type NotificationItem } from "../state/notifications.ts"
import { playSound } from "../audio/synth.ts"
import { openTab } from "./tabs.ts"

const KIND_ICON = {
  email: "bell",
  cash: "download",
  suspend: "alert",
  milestone: "spark",
  purchase: "store",
  error: "alert",
} as const

export function BellButton() {
  const unread = () => view()?.unread ?? 0
  return (
    <Popover>
      <PopoverTrigger
        class="chrome-btn bell-trigger"
        aria-label="Notifications"
        title="Notifications"
        data-testid="toolbar-bell"
      >
        <Icon name="bell" size={17} />
        <Show when={unread() > 0}>
          <span class="chrome-badge" data-testid="bell-unread">
            {unread() > 9 ? "9+" : unread()}
          </span>
        </Show>
      </PopoverTrigger>
      <PopoverContent class="browser-popover bell-panel" side="bottom" align="end" sideOffset={8}>
        <PopoverTitle class="browser-popover-title">Notifications</PopoverTitle>
        <Show
          when={notifications().length > 0}
          fallback={<p class="browser-popover-empty">Nothing yet. Enjoy the quiet.</p>}
        >
          <ul class="bell-list">
            <For each={notifications()} keyed={(item) => item.id}>
              {(item) => <BellRow item={item()} />}
            </For>
          </ul>
        </Show>
      </PopoverContent>
    </Popover>
  )
}

function BellRow(props: { item: NotificationItem }) {
  const target = () => props.item.target
  return (
    <li>
      <button
        class="bell-row"
        data-kind={props.item.kind}
        onClick={() => {
          const next = target()
          if (next !== undefined) {
            openTab(next)
            playSound("tap")
          }
        }}
        data-testid="bell-item"
        data-navigable={target() !== undefined}
      >
        <span class="bell-icon" aria-hidden="true">
          <Icon name={KIND_ICON[props.item.kind]} size={14} />
        </span>
        <span class="bell-copy">
          <span class="bell-title">{props.item.title}</span>
          <Show when={props.item.detail}>{(detail) => <span class="bell-detail">{detail()}</span>}</Show>
        </span>
        <Show when={props.item.kind === "cash"}>
          <span class="bell-cash" aria-hidden="true">
            +
          </span>
        </Show>
      </button>
    </li>
  )
}
