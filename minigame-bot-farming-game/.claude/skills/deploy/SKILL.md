---
name: deploy
description: Deploy Click Farm — to Cloudflare (production, via Alchemy IaC) or to the tailnet (preview, static server behind tailscale serve) — and check it is healthy. Use when asked to deploy, ship, publish, "put it on the tailnet" or "deploy to Cloudflare".
---

# Deploy

## Cloudflare (production)

1. Run the `verify` skill first.
2. `pnpm preview:cloudflare` emulates the exact Cloudflare deployment locally (no credentials) at http://localhost:1337 — smoke-test it.
3. Credentials: either an Alchemy profile (`pnpm --filter @farm/infra exec alchemy profile edit --add Cloudflare`, interactive) or env vars `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit + Account Settings:Read) and `CLOUDFLARE_ACCOUNT_ID`. Never commit them.
4. `pnpm deploy:cloudflare` (stage `prod`) prints the live `url`. `pnpm --filter @farm/infra run plan` previews; `run down` destroys.

## Tailnet (preview)

The game is client-side only; deploying means publishing static files.

1. Run the `verify` skill first; don't deploy a red build.
2. `scripts/deploy.sh` — idempotent. Builds `packages/web/dist`, copies it to
   `~/.local/state/click-farm/site`, serves it with `static-web-server` (from the flake) as the
   systemd user unit `click-farm` on 127.0.0.1:8787, and maps `https://<host>.ts.net:8443` to it
   with `tailscale serve` (port proxying needs no root; serving a directory would). It prints the
   URL and fails loudly if either check fails.
3. Logs: `journalctl --user -u click-farm`. Unpublish: `tailscale serve --https=8443 off`.
4. Smoke-test the live URL in a browser at desktop and mobile widths.
