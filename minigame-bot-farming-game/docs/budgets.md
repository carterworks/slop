# Performance budgets (enforced by `pnpm check`)

| budget                                                          | limit                                              | enforced by                       |
| --------------------------------------------------------------- | -------------------------------------------------- | --------------------------------- |
| Whole page: all JS + CSS of the build, incl. lazy chunks (gzip) | ≤ 1.2 MB                                           | `packages/web/scripts/budget.mjs` |
| CSS (gzip)                                                      | ≤ 60 KB                                            | same                              |
| Sim, 64 devices, games only                                     | ≤ 0.25 ms / tick                                   | `packages/sim/test/perf.test.ts`  |
| Sim, 64 devices, all running bots at their pollHz               | ≤ 1.5 ms / tick                                    | same                              |
| Browser, 24 devices running, devices page open                  | p95 frame ≤ 20 ms, no long task > 50 ms after load | `e2e/perf.spec.ts`                |
| Device-wall thumbnails                                          | ≤ 15 fps each, offscreen ones not drawn            | code review + e2e                 |

Perf tests take the median of several runs and run in CI-like conditions; if a budget
fails, fix the code — do not raise the budget without writing down why here.

## Why 1.2 MB

The product owner set the page budget to 1.2 MB gz (2026-11-25): Solid 2 (≈ 12 KB) +
ui-sdk core (≈ 47 KB for one component, ≈ 100 KB for five) + psychoscript (lazy) fit with
room to spare. The bot interpreter still loads lazily (`bot-runtime` chunk) because the
first minutes are manual play. Frame-time and sim budgets are unchanged.
