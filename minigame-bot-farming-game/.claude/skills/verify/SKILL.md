---
name: verify
description: Run Click Farm's full quality gate (format, lint, typecheck, unit/integration tests, build, bundle budgets, e2e) and triage failures. Use before declaring any change done, or when asked to "check", "verify" or "run the tests".
---

# Verify

1. `pnpm check` from the repo root. It stops at the first failing stage:
   `fmt:check → lint → typecheck → test → build → budget → e2e`.
2. Triage by stage:
   - **fmt:check** — run `pnpm fmt`; never hand-format.
   - **lint** — the message explains the rule's reason (e.g. determinism, module seams). Fix the code; don't disable the rule. If the rule is wrong for a real case, narrow it in `.oxlintrc.json` with a comment-free override and add a line to AGENTS.md "Lessons" saying why.
   - **typecheck** — `pnpm --filter <pkg> typecheck` to scope.
   - **test** — `pnpm --filter @farm/sim test -- <path-or-name>` to rerun one file. A perf test failing means the code regressed: profile it (`node --cpu-prof`) rather than raising the budget (docs/budgets.md).
   - **budget** — `pnpm build && pnpm budget`; look for a dependency that leaked into the initial chunk (psychoscript must stay in the `bot-runtime` chunk).
   - **e2e** — `pnpm e2e -- --project=desktop <spec>`; traces land in `e2e/test-results/`. Open with `pnpm --filter @farm/e2e exec playwright show-trace <zip>`.
3. If a failure came from a mistake a guard could prevent, add the guard (lint rule, test, script) in the same change and note it in AGENTS.md "Lessons".
