import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { AppBoundary } from "./AppBoundary.tsx"

afterEach(cleanup)

function Broken(): never {
  throw new Error("cannot read properties of undefined (reading 'slots')")
}

it("shows what broke instead of a blank page", () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const view = render(
    <AppBoundary>
      <Broken />
    </AppBoundary>,
  )
  const dialog = view.getByRole("dialog", { name: /Wayfarer has encountered a problem/ })
  expect(dialog.textContent).toContain("reading 'slots'")
  expect(view.getByRole("button", { name: "Restart Wayfarer" })).toBeTruthy()
  expect(view.getByRole("button", { name: "Copy my save" })).toBeTruthy()
})
