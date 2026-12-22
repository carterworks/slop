import { describe, expect, it } from "vitest"
import { createFrameTasks } from "./frame-tasks.ts"

describe("frame tasks", () => {
  it("keeps running later tasks when one throws, and reports one error per distinct fault", () => {
    const errors: unknown[] = []
    const calls: string[] = []
    let now = 0
    const tasks = createFrameTasks((error) => errors.push(error), { now: () => now })
    tasks.add(() => {
      calls.push("first")
      throw new Error("draw boom")
    })
    tasks.add(() => calls.push("second"))

    tasks.run(16)
    now += 16
    tasks.run(32)

    expect(calls).toEqual(["first", "second", "first", "second"])
    expect(errors).toHaveLength(1)
    expect(() => tasks.run(48)).not.toThrow()
  })

  it("reports a different fault immediately", () => {
    const errors: unknown[] = []
    let now = 0
    const tasks = createFrameTasks((error) => errors.push(error), { now: () => now })
    const task = () => {
      throw new Error(now === 0 ? "first" : "second")
    }
    tasks.add(task)
    tasks.run(16)
    now += 16
    tasks.run(32)
    expect(errors.map((error) => (error as Error).message)).toEqual(["first", "second"])
  })

  it("stops running unregistered tasks", () => {
    const calls: string[] = []
    const tasks = createFrameTasks(() => {})
    const remove = tasks.add(() => calls.push("once"))
    tasks.run(0)
    remove()
    tasks.run(16)
    expect(calls).toEqual(["once"])
  })
})
