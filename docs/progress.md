# ThreadBuz implementation ledger

## Current handoff

M1 is implemented and its checks pass. The prototype in `prototype/` is unchanged and still runs by itself.

**Next task** — M2, first item: the sign-in page with email and Google, verified sign-up, recovery and sign-out, with mail
captured locally.

No external account is connected. Hosting, live email, payments and a domain all need the owner's separate go-ahead.

| Stage | State | Evidence required |
|---|---|---|
| M1 | Verified locally | See below |
| M2–M5 | Planned | Real permissions, persistence, messaging, isolated reviewers and pilot readiness |
| M6 | Requires evidence | Agency interviews and live pilot outcomes |
| M7–M8 | Planned | Billing fixtures, operations and release QA |
| M9–M15 | Roadmap | Prioritize based on use and costs after M8 |

## Update after every change

Record date, stage, files changed, commands run, observed outcomes, failing tests, decisions and the exact next task. Never
replace unresolved problems with an assumed pass.

## 22 December 2026 · M1 · Brand and foundation

**Built.** pnpm workspace with strict TypeScript (`package.json`, `pnpm-workspace.yaml`, `tsconfig*.json`), PostgreSQL and
Mailpit (`infra/compose.yaml`, `scripts/`), migrations and roles (`packages/db`), configuration validation, health checks and
security headers (`apps/server`), the application frame and room view (`apps/web`), sample data (`apps/server/src/seed.ts`),
tests (`packages/*/test`, `apps/*/test`, `tests/`) and CI (`.github/workflows/ci.yml`).

**Commands and results.** Run in a Linux container with Node 24 and Docker.

| Check | Command | Result |
|---|---|---|
| Lint and types | `pnpm lint`, `pnpm typecheck` | Pass |
| Unit tests | `pnpm test` | 64 passed in 6 files |
| Integration tests on PostgreSQL | `pnpm test:integration` | 18 passed in 2 files |
| Browser tests in Chromium | `pnpm test:e2e` | 28 passed: 26 on the interface, 2 on the built app under its content policy |
| Production build | `pnpm build` | Pass. 188 package licenses, all reviewed |
| Fresh clone, no inherited variables, separate database volume | install, `setup:local`, `infra:up`, `db:migrate`, `db:seed`, `dev`, `test:integration`, `check`, `build` | Pass |

**What the browser tests cover.** Seeded, empty, loading, error and offline states. Light and dark themes. Widths of 360, 390,
768, 1024 and 1440 pixels, 200% zoom and phone landscape. Keyboard paths through menus, dialogs, tabs, the drawer, the
composer and the thread. Automated accessibility scans in both themes.

**Failures found and fixed.** The first fresh-clone run failed on a lint error in `scripts/e2e.ts`; the second passed. The
accessibility scan found tap targets that were too small and labels that did not match their visible text. Vite refused to
share its cache with a running development server, so the browser tests use their own cache directory.

**Not checked.** Firefox, WebKit and physical phones. No load test. Message, account and review features do not exist yet, so
nothing here is evidence for them. Without `apps/web/dist`, one integration test skips itself; `pnpm build` first runs all 18.

**External dependencies.** None for M1. The owner asked for Google sign-in on 22 December 2026 and holds the client ID and
secret in a hosting account. They are not needed to build or test, and are not in this repository.

**Decisions.** Recorded in [decisions.md](decisions.md).

## Initial reference checks, 22 December 2026

- The browser preview opened the seeded launch room, rendered the original artwork and displayed two replies. Adding a sample reply raised the count to three. Reloading and reopening the thread displayed the new text. Test changes belong only to the test browser.
- JavaScript syntax checked with Node. The calculator passed its three example totals of $15.60, $52.13 and $60.45 plus checks for email, storage, operations and media thresholds.
- Milestone checklists are under [docs/milestones](milestones/README.md). Begin with [M1](milestones/M1.md). No load test, live billing, production authentication, mobile device test, security audit or multi-user test has been claimed.
