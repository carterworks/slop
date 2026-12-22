import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { page } from "vitest/browser"
import { GameStage } from "../GameStage.tsx"

afterEach(() => cleanup())

it("closes an ad with its [x] and scores", async () => {
  const { container } = render(<GameStage game="popblock" onFinish={() => {}} />)
  await page.getByRole("button", { name: /play/i }).click()
  const score = () => Number(container.querySelector("[data-testid=score]")?.textContent)
  await expect
    .poll(() => container.querySelector("button[aria-label^=Open]") !== null, { timeout: 15_000 })
    .toBe(true)
  const open = container.querySelector<HTMLElement>("button[aria-label^=Open]")
  const name = open?.getAttribute("aria-label")?.replace(/^Open /, "") ?? ""
  await page
    .getByRole("button", { name: `Close ${name}`, exact: true })
    .first()
    .click()
  await expect.poll(score).toBeGreaterThan(0)
})
