import type { World } from "../../world/types.ts"
import { useSiteMutation, useSiteQuery } from "../kit.ts"

export const HOST = "buxbonanza.biz"

/** Signed out, the record still exists, but every member action would fail with NotSignedIn. */
export const memberOf = (w: World) => (w.profile?.signedIn ? (w.profile.bux ?? null) : null)

/** The member record as BuxBonanza's server reports it. */
export const useMembership = () => useSiteQuery(HOST, "member", memberOf)

export const useJoin = () => useSiteMutation(HOST, "join", () => ({ type: "joinBux" }))

export const useLinkBank = () => useSiteMutation(HOST, "link-bank", () => ({ type: "linkBank" }))
