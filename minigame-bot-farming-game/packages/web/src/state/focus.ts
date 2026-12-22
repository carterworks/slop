import { createSignal } from "solid-js"

/** Device whose big screen is open (detail panel); sounds follow it. */
export const [focusedDevice, setFocusedDevice] = createSignal<string | null>(null)
