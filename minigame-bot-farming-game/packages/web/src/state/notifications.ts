import { createSignal } from "solid-js"
import type { SiteTarget } from "../shell/types.ts"

export type NotificationKind = "email" | "cash" | "suspend" | "milestone" | "purchase" | "error"

export interface NotificationItem {
  readonly id: number
  readonly kind: NotificationKind
  readonly title: string
  readonly detail?: string
  /** Where clicking the notification goes. */
  readonly target?: SiteTarget
  /** Game tick it happened at, for "1m ago" labels that freeze with the sim. */
  readonly tick: number
}

export type NotificationDraft = Omit<NotificationItem, "id" | "tick">

const MAX_ITEMS = 40

export const [notifications, setNotifications] = createSignal<readonly NotificationItem[]>([])
let nextId = 1

export function pushNotification(draft: NotificationDraft, tick: number): void {
  setNotifications((current) => [{ ...draft, id: nextId++, tick }, ...current].slice(0, MAX_ITEMS))
}

export function clearNotifications(): void {
  setNotifications([])
}
