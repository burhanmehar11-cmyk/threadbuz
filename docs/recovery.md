# Backup, restore and other emergencies

Rehearsed with sample workspaces only. The figures are in [progress](progress.md).

## Every night

```bash
pnpm backup
```

Makes one folder in `BACKUP_ROOT` (default `var/backups`): the database, every picture, what a restored copy is compared with, and the names of
the settings in use. Each part is sealed with GnuPG (AES-256) and `BACKUP_KEY`. A copy counts only when nothing is missing, and seven are kept.
Afterwards copy the folder to another place, together with `deletions.json`. Keep `BACKUP_KEY` and the values of the settings in a password manager, away
from the server. `pnpm operator status` says how old the newest copy is.

It needs `gpg`, and `pg_dump` of the server's version or Docker.

**The hosted database.** Run it on a computer of your own, with the direct (not pooled) connection string of the owner of the database. The pictures are inside the
database there. Vercel can't run this, and Neon's own history reaches back 6 hours on the free plan. Until this runs somewhere every night, the live site has no backup worth the name.

```bash
BACKUP_DATABASE_URL='postgresql://…?sslmode=require' BACKUP_KEY='…' pnpm backup
```

## Is the copy any good?

```bash
pnpm restore:verify
```

Brings the newest copy back into a database that is thrown away again. It compares the number of rows in every table, sampled messages and the exact bytes of
every approved picture, forgets workspaces that were deleted since, and cancels every letter that was still waiting. Run it before real clients come, after a change
of the database and once a month. The report is `var/backups/last-verified.json`.

## The database is gone

1. Start an empty PostgreSQL 18 and set `ADMIN_DATABASE_URL` and the five database addresses to it.
2. `pnpm restore threadbuz_restored`. It never writes over an existing database.
3. Move the restored picture folder it names to `FILE_ROOT`. With `s3`, upload its files under their names. With `database`, nothing is left to do if the copy came from such a server.
4. Point the database addresses at `threadbuz_restored` and start **one** server. Sign in, open a conversation and a picture.
5. Start the worker. Everybody has to sign in again. Up to a day of messages may be missing, so tell people.

The goal is at most 24 hours of lost data and four hours of work.

## Somebody deleted a workspace by mistake

It is closed at once and deleted for good after `DELETION_DAYS` (7). Until then:

```bash
pnpm operator keep-workspace <workspace id>
```

## Somebody lost their phone and the recovery codes

Make sure that it is really them, not by email alone. Then:

```bash
pnpm operator reset-two-step <email>
```

## Something was seen by the wrong person

1. The owner of the workspace turns off **Settings › Workspace › Sharing with clients**. Every client link closes.
2. Remove or suspend the account in question. Its open windows end at once.
3. Don't delete anything. The history under **Settings › Usage and data** and the server's log, which holds no message text, show what happened.
4. Find out who was affected, and tell them as the law and your contracts require.

## Mail doesn't go out

`pnpm operator status` lists what waits and why. Letters are tried again for hours. `daily_limit` means the day's allowance is used up: signing in keeps
`MAIL_AUTH_RESERVE` of `MAIL_DAILY_LIMIT`, everything else waits until midnight UTC. Letters are never sent twice.

## Going back to the version before

See [hosting](hosting.md#going-back). New columns and tables stay, and the version before works with them. This is tested for each release that changes the database.
