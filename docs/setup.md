# Local setup

Everything runs on your own machine with fictional data. There are no accounts to create and no keys to obtain.

## Requirements

- Node 22.22 or later. The project itself uses Node 24.24.0, which pnpm downloads for you.
- pnpm 10.14 or later. `corepack enable` installs the pinned version.
- Docker Engine with Compose, or a compatible runtime such as Podman, OrbStack or Colima.

## First run

```bash
pnpm install --frozen-lockfile
pnpm setup:local
pnpm infra:up
pnpm db:migrate
pnpm db:seed
pnpm dev
```

`setup:local` creates `.env` with three independent random secrets. Running it again keeps your values and adds only new
settings. `infra:up` starts PostgreSQL and Mailpit, waits until both are healthy, then creates the database roles. Every port
is bound to 127.0.0.1.

`pnpm dev` starts the API, the worker (from M2) and the client together. Ctrl+C stops all of them.

## Ports

| Port | Service | Setting |
|---|---|---|
| 3000 | Client | `APP_ORIGIN` |
| 3001 | API in development, reached through the client | `API_PORT` |
| 5432 | PostgreSQL | `POSTGRES_PORT`, plus the port in each `*_DATABASE_URL` |
| 1025, 8025 | Mailpit SMTP and mail viewer | `SMTP_PORT`, `MAILPIT_UI_PORT` |

## Without Docker

Point `ADMIN_DATABASE_URL` at any PostgreSQL 18 server that you administer, then run `pnpm db:bootstrap` in place of
`pnpm infra:up`. Run [Mailpit](https://mailpit.axllent.org) separately on port 1025.

## In a Claude Code cloud session

Docker is installed but its daemon is not running. Start it once per session, then continue as above.

```bash
dockerd > /tmp/dockerd.log 2>&1 &
```

## Tests

```bash
pnpm check
```

```bash
pnpm test:integration
```

```bash
pnpm test:e2e
```

Integration and browser tests create their own databases, named `tb_test_…`, and remove them afterwards. They never touch
your development data. `pnpm test:e2e:ui` runs only the interface tests and needs no database.
Outside this container, install the test browser once with `pnpm exec playwright install chromium`.

## Changing the database

Migrations are numbered SQL files in `packages/db/migrations`. Add a new file. Never edit one that has been released: its
checksum is recorded and the next `db:migrate` will refuse to continue. The API stays in a "not ready" state until the schema
matches the build, so a stale database fails clearly.

## Start again

```bash
pnpm infra:reset
```

This deletes the local database and captured mail. It works only when `APP_ENV=development`.

## Common problems

| Message | Fix |
|---|---|
| `PostgreSQL is not reachable` | `pnpm infra:up`. If that fails, start Docker first. |
| `The database schema is … and this code expects …` | `pnpm db:migrate` |
| `changed after it was applied` | You edited an applied migration. Restore the file, or in development run `pnpm infra:reset` and start again. |
| `port is already allocated` | Change the port as described above. |
| `EBADDEVENGINES` | Use `pnpm`, not `npm` or `npx`. |
