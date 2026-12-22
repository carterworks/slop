import { expect, it } from "vitest"
import { buildScenario } from "../../debug/scenarios.ts"
import { memberOf } from "./useMember.ts"

it("a member is only a member while signed in", () => {
  const world = buildScenario("member", 1_000_000)
  expect(memberOf(world)).not.toBeNull()
  const signedOut = { ...world, profile: { ...world.profile!, signedIn: false } }
  expect(memberOf(signedOut)).toBeNull()
})
