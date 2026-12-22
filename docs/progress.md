# ThreadBuz implementation ledger

## Current handoff

M1 is implemented and its checks pass. The prototype in `prototype/` is unchanged and still runs by itself.

**Next task** — M2, first item: verified sign-up and sign-in on the staff authentication tables, with mail captured locally.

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

@@EVIDENCE@@

**Decisions.** Recorded in [decisions.md](decisions.md).

## Initial reference checks, 22 December 2026

- The browser preview opened the seeded launch room, rendered the original artwork and displayed two replies. Adding a sample reply raised the count to three. Reloading and reopening the thread displayed the new text. Test changes belong only to the test browser.
- JavaScript syntax checked with Node. The calculator passed its three example totals of $15.60, $52.13 and $60.45 plus checks for email, storage, operations and media thresholds.
- Milestone checklists are under [docs/milestones](milestones/README.md). Begin with [M1](milestones/M1.md). No load test, live billing, production authentication, mobile device test, security audit or multi-user test has been claimed.
