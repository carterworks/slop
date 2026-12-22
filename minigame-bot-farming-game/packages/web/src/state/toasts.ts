import { toast as uiToast } from "@ui-sdk/solid/toast"

export type ToastKind = "info" | "success" | "warn" | "error"

export interface ToastAction {
  readonly label: string
  readonly onAction: () => void
}

export interface ToastExtra {
  readonly action?: ToastAction
}

/** Thin wrapper so game code never picks a toast implementation. */
export function notify(message: string, kind: ToastKind = "info", detail?: string, extra?: ToastExtra): void {
  const options =
    detail === undefined && extra?.action === undefined
      ? undefined
      : {
          ...(detail === undefined ? {} : { description: detail }),
          ...(extra?.action === undefined ? {} : { action: extra.action }),
        }
  switch (kind) {
    case "success":
      uiToast.success(message, options)
      break
    case "warn":
      uiToast.warning(message, options)
      break
    case "error":
      uiToast.error(message, options)
      break
    default:
      uiToast.info(message, options)
  }
}
