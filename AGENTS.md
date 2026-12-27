# AGENTS.md

## Overview & Stack
`sYnTools` is a customized IT-Tools fork built with Vue 3, Vite, TypeScript, UnoCSS, Vitest, Playwright, and deployed via Cloudflare Workers (`wrangler.jsonc`).
- Default branch: `sYn-local-config` (PRs target `sYn-local-config`, not `main`).
- Package manager: `pnpm` (`pnpm-lock.yaml`, CI pins pnpm `12.6.0`).
- `src/tools/` — Individual developer tools.
- `locales/` — i18n YAML files.
- `scripts/` — Tool scaffolding, conflict-marker check, brand icon generation, i18n extraction, release helpers.

## Commands & Checks
CI (`.github/workflows/syntools-ci.yml`) runs:
- `pnpm install --frozen-lockfile`
- `pnpm lint` — `node scripts/check-conflict-markers.mjs && oxlint src`.
- `pnpm typecheck` — `vue-tsc --noEmit -p tsconfig.vitest.json --composite false`.
- `TZ=UTC pnpm test:unit -- --run` — Vitest unit tests.
- `pnpm build` — `vite build`.
- E2E subset in CI: `TZ=UTC pnpm exec playwright test src/syntools-core.e2e.spec.ts src/components/NavbarButtons.e2e.spec.ts --project=chromium`.

Other useful scripts:
- `pnpm dev` — Start Vite dev server.
- `pnpm lint:fix` / `pnpm fmt` / `pnpm fmt:check` — Lint autofix and `oxfmt` formatting checks.
- `pnpm script:create:tool` — Scaffold a new tool under `src/tools/`.
- `pnpm test:e2e` — Full Playwright E2E suite.

## Git & Repo Hygiene
- Do not modify `src/tools/gitignore-generator/gitignore-templates.json` by hand unless regenerating via `pnpm script:update:git-templates`.
- Keep LF (`\n`) line endings only; verify `git diff --check` is clean.
- Use Conventional Commit prefixes. Never push directly to `sYn-local-config` or merge PRs without authorization.
