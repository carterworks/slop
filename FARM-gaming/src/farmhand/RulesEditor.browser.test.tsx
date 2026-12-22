import { cleanup, render } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, expect, it } from "vitest"
import { blocks, starterRules } from "../games/bonk/blocks.ts"
import type { Program } from "../games/blocks.ts"
import { RulesEditor } from "./RulesEditor.tsx"

afterEach(cleanup)

const seen: { program: Program } = { program: [] }
function Harness(props: { tier?: number; maxRules?: number }) {
  const [program, setProgram] = useState<Program>(starterRules)
  return (
    <RulesEditor
      blocks={blocks}
      program={program}
      onChange={(p) => {
        seen.program = p
        setProgram(p)
      }}
      tier={props.tier ?? 0}
      maxRules={props.maxRules ?? 3}
      label="Bonk rules"
    />
  )
}

it("edits a rule's options with the phone's own pickers", async () => {
  const view = render(<Harness />)
  await userEvent
    .setup()
    .selectOptions(view.getByRole("combobox", { name: "Rule 1 kind" }), "gopher")
  expect(seen.program[0]?.when.params["kind"]).toBe("gopher")
})

it("shows locked options with the Block Pack that unlocks them", () => {
  const view = render(<Harness tier={0} />)
  const soonest = view.getByRole("option", { name: /leaving soonest \(Block Pack 1\)/ })
  expect((soonest as HTMLOptionElement).disabled).toBe(true)
})

it("reorders with the handle's arrow keys", async () => {
  const view = render(<Harness />)
  view.getByRole("button", { name: /Move rule 2/ }).focus()
  await userEvent.setup().keyboard("{ArrowUp}")
  expect(seen.program.map((r) => r.when.block)).toEqual(["always", "critter"])
})

it("reorders by dragging the handle", () => {
  const view = render(<Harness />)
  const cards = view.getAllByRole("listitem")
  const second = cards[1]!.getBoundingClientRect()
  const handle = view.getByRole("button", { name: /Move rule 1/ })
  const at = (y: number) => ({ pointerId: 1, button: 0, clientY: y, bubbles: true })
  handle.dispatchEvent(
    new PointerEvent("pointerdown", at(cards[0]!.getBoundingClientRect().top + 5)),
  )
  handle.dispatchEvent(new PointerEvent("pointermove", at(second.bottom - 2)))
  handle.dispatchEvent(new PointerEvent("pointerup", at(second.bottom - 2)))
  return expect.poll(() => seen.program.map((r) => r.when.block)).toEqual(["always", "critter"])
})

it("adds rules up to the slots the player owns, and deletes them", async () => {
  const user = userEvent.setup()
  const view = render(<Harness maxRules={3} />)
  await user.click(view.getByRole("button", { name: "+ add rule" }))
  expect(seen.program).toHaveLength(3)
  expect((view.getByRole("button", { name: "+ add rule" }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  await user.click(view.getByRole("button", { name: "Delete rule 1" }))
  expect(seen.program).toHaveLength(2)
})
