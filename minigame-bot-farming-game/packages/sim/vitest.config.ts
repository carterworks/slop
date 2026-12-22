import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // The bot and minigame budgets are wall-clock tests; parallel files distort them.
    fileParallelism: false,
  },
})
