import { useMutation, useQuery } from "@tanstack/react-query"
import { Effect } from "effect"
import { useApp, useWorld } from "../app/context.tsx"
import { WorldService } from "../runtime/services.ts"
import type { Command, ResultOf } from "../world/commands.ts"
import { describeError, type DomainError } from "../world/errors.ts"
import type { Profile, World } from "../world/types.ts"

export type SiteQueryMeta = { readonly select: (w: World) => unknown }

/**
 * Read world data the way a website would: as a request to its server, with
 * that server's latency, cached by TanStack Query and refetched whenever the
 * world changes. `select` must be pure; it runs "on the server".
 */
export function useSiteQuery<T>(host: string, name: string, select: (w: World) => T) {
  const app = useApp()
  return useQuery({
    queryKey: [host, name],
    queryFn: () =>
      app.request(
        host,
        `GET ${name}`,
        Effect.map(
          Effect.flatMap(WorldService, (w) => w.get),
          select,
        ),
      ),
    meta: { select } satisfies SiteQueryMeta,
  })
}

/** Send a command as a POST to `host`. Domain errors reject with a DomainError. */
export function useSiteMutation<V = void, C extends Command = Command>(
  host: string,
  name: string,
  toCommand: (vars: V) => C,
) {
  const app = useApp()
  return useMutation<ResultOf<C>, DomainError, V>({
    mutationKey: [host, name],
    mutationFn: (vars) =>
      app.request(
        host,
        `POST ${name}`,
        Effect.flatMap(WorldService, (w) => w.dispatch(toCommand(vars))),
      ),
  })
}

export const errorText = (e: DomainError | null | undefined) => (e ? describeError(e) : null)

/** The signed-in profile, or null. Instant: the browser "has the cookie". */
export const useSession = (): Profile | null =>
  useWorld((w) => (w.profile?.signedIn ? w.profile : null))

/** Whether an Omnivore account exists at all, signed in or not. */
export const useHasAccount = () => useWorld((w) => w.profile !== null)
