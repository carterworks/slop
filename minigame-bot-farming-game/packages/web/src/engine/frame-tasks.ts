import { createErrorReporter } from "./errors.ts"

export type FrameTask = (now: number) => void

export interface FrameTasksOptions {
  readonly now?: () => number
}

export interface FrameTasks {
  add(task: FrameTask): () => void
  run(now: number): void
}

/** Fan-out for canvas drawing. One broken renderer must not starve every other canvas. */
export const createFrameTasks = (report: (error: unknown) => void, options: FrameTasksOptions = {}): FrameTasks => {
  const tasks = new Set<FrameTask>()
  const reported = createErrorReporter(report, options.now === undefined ? {} : { now: options.now })
  return {
    add(task) {
      tasks.add(task)
      return () => tasks.delete(task)
    },
    run(now) {
      for (const task of tasks) {
        try {
          task(now)
        } catch (error) {
          reported(error)
        }
      }
    },
  }
}
