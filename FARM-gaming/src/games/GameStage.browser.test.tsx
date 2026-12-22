import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { page } from "vitest/browser"
import { GameStage } from "./GameStage.tsx"

const solve = (question: string) => {
  const [a, op, b] = question.split(" ")
  const x = Number(a)
  const y = Number(b)
  return op === "+" ? x + y : op === "-" ? x - y : x * y
}

describe("GameStage", () => {
  afterEach(() => cleanup())

  it("plays Brain Cash Blitz from the title card and scores right answers", async () => {
    const finished: number[] = []
    const { container } = render(<GameStage game="math" onFinish={(s) => finished.push(s)} />)

    await page.getByRole("button", { name: /play/i }).click()
    const question = () => container.querySelector<HTMLElement>("[data-question]")
    const score = () => Number(container.querySelector("[data-testid=score]")?.textContent)

    await expect.poll(() => container.querySelector("output")?.textContent).toBe("3")
    // The answer buttons sit under the countdown overlay until play starts.
    await expect
      .poll(() => container.querySelector("[data-testid=score]") && !hasCountdown(container), {
        timeout: 5_000,
      })
      .toBe(true)

    for (let round = 0; round < 3; round++) {
      // Answers are ignored while the next question loads (the answer pad is dimmed).
      await expect.poll(() => container.querySelector("[data-loading]") === null).toBe(true)
      const asked = question()?.dataset["question"]
      expect(asked).toMatch(/^\d+ [+\-x] \d+$/)
      const before = score()
      await page.getByRole("button", { name: String(solve(asked ?? "")), exact: true }).click()
      await expect.poll(score).toBeGreaterThan(before)
    }

    expect(score()).toBeGreaterThan(0)
    expect(finished).toEqual([])
  })
})

function hasCountdown(root: HTMLElement) {
  const status = root.querySelector("output, [role=status]")
  return status !== null && /^[123]$/.test(status.textContent ?? "")
}
