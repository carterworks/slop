import { QueryClientProvider } from "@tanstack/react-query"
import type { Result } from "effect"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import type { SlotLive } from "../bot/farm.ts"
import type { Command, ResultOf } from "../world/commands.ts"
import type { DomainError } from "../world/errors.ts"
import type { Profile, World } from "../world/types.ts"
import type { SiteQueryMeta } from "../sites/kit.ts"
import type { App } from "./app.ts"

const AppContext = createContext<App | null>(null)

/**
 * The "server push": after any world change, refetch only the on-screen
 * queries whose selected data actually changed. Refetching everything made
 * pages flash "Loading..." on every bot payout; refetching on events only
 * missed commands that change state without emitting one.
 */
function refreshChanged(app: App, world: World) {
  for (const query of app.queryClient.getQueryCache().findAll()) {
    const meta = query.meta as SiteQueryMeta | undefined
    if (!meta?.select) continue
    if (JSON.stringify(meta.select(world)) === JSON.stringify(query.state.data)) continue
    // A page not on screen would show its stale copy when you return to it; drop it instead.
    if (query.isActive())
      void app.queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true })
    else app.queryClient.removeQueries({ queryKey: query.queryKey, exact: true })
  }
}

export function AppProvider({ app, children }: { app: App; children: ReactNode }) {
  useEffect(() => app.store.subscribe((world) => refreshChanged(app, world)), [app])
  return (
    <AppContext value={app}>
      <QueryClientProvider client={app.queryClient}>{children}</QueryClientProvider>
    </AppContext>
  )
}

export function useApp(): App {
  const app = use(AppContext)
  if (!app) throw new Error("useApp needs <AppProvider>")
  return app
}

/** Subscribe to a slice of the world. Selectors must return stable references or primitives. */
export function useWorld<T>(select: (w: World) => T): T {
  const { store } = useApp()
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getState()),
    () => select(store.getState()),
  )
}

export const useProfile = (): Profile | null => useWorld((w) => w.profile)

export function useDispatch() {
  const { store } = useApp()
  return useCallback(
    <C extends Command>(cmd: C): Result.Result<ResultOf<C>, DomainError> => store.dispatch(cmd),
    [store],
  )
}

export function useBotSlots(): readonly SlotLive[] {
  const { farm } = useApp()
  return useSyncExternalStore(farm.subscribe, farm.getSnapshot, farm.getSnapshot)
}
