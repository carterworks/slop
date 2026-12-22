import { createContext, use, type ReactNode } from "react"

export type InfoBar = {
  readonly id: string
  readonly message: string
  readonly actions: readonly { readonly label: string; readonly run: () => void }[]
}

/** Browser-level UI a site may ask for, like Firefox's yellow notification bar. */
export type ChromeApi = {
  readonly showInfoBar: (bar: InfoBar) => void
  readonly dismissInfoBar: (id: string) => void
}

const ChromeContext = createContext<ChromeApi | null>(null)

export function ChromeProvider({ api, children }: { api: ChromeApi; children: ReactNode }) {
  return <ChromeContext value={api}>{children}</ChromeContext>
}

export function useChrome(): ChromeApi {
  const api = use(ChromeContext)
  if (!api) throw new Error("useChrome must be used inside the browser")
  return api
}
