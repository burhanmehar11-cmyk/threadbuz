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

`pnpm dev` starts the API, the worker and the client together. Ctrl+C stops all of them.

| Open | What it is |
|---|---|
| http://localhost:3000 | The public website, with drafts and templates marked as such |
| http://localhost:3000/demo | The sample walkthrough. It needs no account and no database, and forgets everything on reload. |
| http://localhost:3000/open | The app: sign in, or continue in your workspace |
| http://localhost:3000/preview.html | The app's interface on sample data |
| http://localhost:8025 | Captured mail |

`pnpm db:seed` prints the sample accounts.

Registration is by invitation unless `ALLOW_PUBLIC_SIGNUP` is `true`. This prints a link for somebody who will own a new
workspace. It works once, for seven days, and only with that address:

```bash
pnpm invite:owner maya@example.com --tier studio
```

## Public website

It is made of plain HTML pages that are written at build time. In development every page is rendered again when you load it.
`.env` decides what it offers, and [.env.example](../.env.example) lists the settings. `SITE_MODE` is `preview` by default, which shows no sign-in button. Set
it to `pilot` and restart `pnpm dev` to see one. Prices appear only if you set `PLAN_PRICES`, with a note that they are proposed.

A build for `localhost` contains drafts, unfinished templates and proposed prices. A build for any other address leaves them out.

| Task | Command |
|---|---|
| Unit tests: demo steps, plan limits, settings, metadata, events | `pnpm test:marketing` |
| Scan the finished pages after `pnpm build` | `pnpm check:marketing` |
| Browser tests of a local, an invitation-only and a launched release | `pnpm test:e2e:marketing` |
| The same in more browsers, once they are installed | `SITE_BROWSERS=chromium,firefox,webkit pnpm test:e2e:marketing` |
| Draw the link pictures again after changing a title | `pnpm --filter @threadbuz/web covers` |
| Take the pictures in `docs/evidence/M1.5` again | `node tests/e2e/marketing/pictures.ts` |

Set `MARKETING_ANALYTICS=test` and open http://localhost:3000/dev/events in a second tab to watch what would be counted. Nothing
leaves the browser.

Texts are in `apps/web/src/marketing/content` and `apps/web/src/marketing/pages`. All addresses, titles and descriptions are in
`apps/web/src/marketing/routes.ts`. An article is a Markdown file in `content/articles`. It appears outside your machine
only with `state: published` and a date.

## Pictures

They are kept in `FILE_ROOT`, outside of everything a browser can reach. `FILE_DRIVER=database` keeps them in PostgreSQL instead, as the hosted build
does. Pictures stay where they were stored when you change this, so change it only on an empty system. `MAX_UPLOAD_BYTES` limits one
picture and `STORAGE_LIMIT_BYTES` everything together.

## Client reviews

Reviews need nothing but the local mail viewer. This is the whole way, with you in both roles:

1. Open http://localhost:3000/open, sign in as one of the sample accounts that `pnpm db:seed` printed, and send a picture in a channel.
2. Open the menu of that message, choose **Request review**, and write to any address you make up, such as `nora@sola.example`.
   Nothing leaves your machine.
3. Read the letter at http://localhost:8025 and open its link in another browser or a private window. That is the client.
4. The code for the client arrives in the same mail viewer. Approve, or ask for a change.
5. The answer is in the thread of the message, under **All reviews**, and in a letter to whoever asked.

`REVIEW_DAYS` is how long a link works, 7 by default and 30 at most. `REVIEW_REMINDER_HOURS` is when the one reminder goes out, 48 by
default, and 0 turns it off. To see a reminder at once, set it, restart `pnpm dev`, and send a new request: the time is fixed when the
request is sent.

## Backup and restore

`pnpm backup`, then `pnpm restore:verify`. Older setups need a line `BACKUP_KEY=` with a long random value in `.env`. `pnpm operator` lists the commands of the
operator. [Recovery](recovery.md) explains all of them.

## Ports

| Port | Service | Setting |
|---|---|---|
| 3000 | Client | `APP_ORIGIN` |
| 3001 | API in development, reached through the client | `API_PORT` |
| 5432 | PostgreSQL | `POSTGRES_PORT`, plus the port in each `*_DATABASE_URL` |
| 1025, 8025 | Mailpit SMTP and mail viewer | `SMTP_PORT`, `MAILPIT_UI_PORT` |
| 3190–3194 | Used by the browser tests while they run | `E2E_PORT` for 3191 |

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

```bash
pnpm test:e2e:marketing
```

Integration and browser tests create their own databases, named `tb_test_…`, and remove them afterwards. They never touch
your development data. `pnpm test:e2e:ui` runs only the interface tests. It needs no database, and neither do the tests of the
public website.
Outside this container, install the test browser once with `pnpm exec playwright install chromium`.

## Changing the database

Migrations are numbered SQL files in `packages/db/migrations`. Add a new file. Never edit one that has been released: its
checksum is recorded and the next `db:migrate` will refuse to continue. The API stays in a "not ready" state until the schema
matches the build, so a stale database fails clearly.

## Start again

```bash
pnpm infra:reset
```

This deletes the local database, the pictures in `var/private` and captured mail. It works only when `APP_ENV=development`. Then
continue with `pnpm infra:up`, `pnpm db:migrate` and `pnpm db:seed`.

## Common problems

| Message | Fix |
|---|---|
| `PostgreSQL is not reachable` | `pnpm infra:up`. If that fails, start Docker first. |
| `The database schema is … and this code expects …` | `pnpm db:migrate` |
| `changed after it was applied` | You edited an applied migration. Restore the file, or in development run `pnpm infra:reset` and start again. |
| `port is already allocated` | Change the port as described above. |
| `EBADDEVENGINES` | Use `pnpm`, not `npm` or `npx`. |
