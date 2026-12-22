# ThreadBuz

**Team chat. Clear decisions.** ThreadBuz is web-first team chat in which a team can discuss work privately and show a
client only the exact version that is ready for review.

> In development. No live email or payment is connected, and nobody should keep real client work in it yet. The state of every
> milestone is recorded in [docs/progress.md](docs/progress.md).

## Run it locally

You need Node 22.22 or later, pnpm 10.14 or later, and Docker with Compose. No account, API key or cloud service is needed.

```bash
pnpm install --frozen-lockfile
pnpm setup:local
pnpm infra:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

| Open | What it is |
|---|---|
| http://localhost:3000 | The public website, and at `/demo` a walkthrough with sample data that needs no account |
| http://localhost:3000/open | The application: sign in, or continue in your workspace |
| http://localhost:3000/preview.html | The interface on sample data, with `?state=empty`, `loading`, `error` and `offline` |
| http://localhost:8025 | Every email the application has sent. Nothing leaves this machine. |

`pnpm db:seed` prints the sample accounts. They are fictional and the seed refuses any database that is not marked as a
development database. More detail, alternatives to Docker and troubleshooting are in [docs/setup.md](docs/setup.md).

## Commands

| Command | Purpose |
|---|---|
| `pnpm check` | Lint, types and unit tests |
| `pnpm test:integration` | Real PostgreSQL, one throwaway database per test file |
| `pnpm test:e2e` | Builds the application and drives it in a browser |
| `pnpm test:e2e:marketing` | Drives three releases of the public website in a browser |
| `pnpm check:marketing` | Scans the finished public pages after a build |
| `pnpm build` | Production bundles in `apps/web/dist` and `apps/server/dist` |
| `pnpm infra:down` / `pnpm infra:reset` | Stop the local services / also delete their data |

## Layout

| Path | Contents |
|---|---|
| `apps/web` | React client, and the public website in `src/marketing` |
| `apps/server` | Fastify API, authentication, Socket.IO gateway, worker |
| `packages/contracts` | Request, response and event schemas shared by both |
| `packages/db` | SQL migrations, tenant context, roles |
| `packages/testkit` | Temporary databases and test identities |
| `infra` | Local services |
| `tests` | Integration and browser tests |
| `prototype`, `brand` | The original interactive reference and brand assets. Kept unchanged. |

## Documents

- [Setup](docs/setup.md)
- [Hosting](docs/hosting.md)
- [Decisions](docs/decisions.md)
- [Engineering specification](docs/engineering-spec.md)
- [Milestones](docs/milestones/README.md) and [progress](docs/progress.md)

## Main versions

Exact versions are pinned in `pnpm-workspace.yaml` and `pnpm-lock.yaml`.

| Runtime | Server | Client | Tests |
|---|---|---|---|
| Node 24.24.0 | Fastify 5.12.10 | React 19.3.1 | Vitest 5.1.2 |
| PostgreSQL 18.7 | Better Auth 1.7.31 | React Router 8.5.5 | Playwright 1.63.0 |
| TypeScript 6.0.3 | Socket.IO 4.8.4 | TanStack Query 5.108.9 | axe 4.14.1 |
| pnpm 10.28.0 | Zod 4.6.7, sharp 0.35.6 | Vite 8.4.5 | |

`pnpm build` writes the licenses of everything that ships to `apps/web/dist/licenses.txt` and stops if an unreviewed
license appears. ThreadBuz itself is not open source. It is independent software with no affiliation to Slack.
