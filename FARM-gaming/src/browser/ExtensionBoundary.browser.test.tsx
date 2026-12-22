import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { ExtensionBoundary } from "./ExtensionBoundary.tsx"

afterEach(cleanup)

function Broken(): never {
  throw new Error("Invalid hook call")
}

it("a crashing extension shows its own error panel and leaves the page alone", () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  render(
    <div>
      <p>the page</p>
      <ExtensionBoundary name="FARMhand" onClose={() => {}}>
        <Broken />
      </ExtensionBoundary>
    </div>,
  )
  expect(screen.getByText("the page")).toBeTruthy()
  expect(screen.getByRole("alert", { name: "FARMhand" }).textContent).toMatch(/stopped working/)
  expect(screen.getByRole("button", { name: "Restart extension" })).toBeTruthy()
})
