import type { GameEvent } from "@farm/sim"
import { playSound } from "../audio/synth.ts"
import { formatMoney } from "../format.ts"
import { focusedDevice } from "../state/focus.ts"
import { PERSONAL_ID } from "../state/constants.ts"
import { onGameEvent } from "../state/events.ts"
import { notify } from "../state/toasts.ts"
import { openTab } from "./tabs.ts"

const isManualPlay = (deviceId: string): boolean => deviceId === PERSONAL_ID || deviceId === focusedDevice()

/**
 * The browser's own feedback layer: OS-style toasts for things a person did not trigger
 * themselves, plus the sound design. Kept out of game.ts so state never imports the shell.
 */
export function installEventFeedback(): () => void {
  const off = onGameEvent((event: GameEvent) => {
    switch (event.type) {
      case "email":
        notify(`ZooMail · ${event.subject}`, "info", "New message", {
          action: {
            label: "Open",
            onAction: () => openTab({ site: "zoomail", path: `inbox/${event.emailId}` }),
          },
        })
        playSound("email")
        break
      case "cashOutLanded":
        notify("Cash out landed", "success", `${formatMoney(event.amount)} reached Neighborly Bank`)
        playSound("cash")
        break
      case "accountSuspended":
        notify("PlayCash account suspended", "warn", "Trust & Safety noticed something.")
        playSound("suspend")
        break
      case "purchase":
        notify(`Bought ${event.item}`, "info", `-${formatMoney(event.cost)}`)
        playSound("purchase")
        break
      case "adPaid":
        if (isManualPlay(event.deviceId)) playSound("paid")
        break
      case "point":
        if (isManualPlay(event.deviceId)) playSound("point")
        break
      case "gameOver":
        if (isManualPlay(event.deviceId)) playSound("over")
        break
      case "adRejected":
        if (isManualPlay(event.deviceId)) playSound("error")
        break
      case "botCrashed":
        playSound("error")
        break
      case "milestone":
        playSound("purchase")
        break
      default:
        break
    }
  })
  return off
}
