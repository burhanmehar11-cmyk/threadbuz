# Hosting

ThreadBuz runs on Vercel with a connected PostgreSQL database. This page says how a release happens, what the build changes,
which settings exist, how to go back, and where the limits are.

## How a release happens

Every push to `main` becomes a production deployment. Branches named `claude/…` are not deployed. Any other branch would
get a preview. Vercel runs `pnpm build:vercel`, which

1. builds the public pages for the deployment's own address, and the app,
2. bundles the API into one function and copies everything else to the CDN,
3. prepares the connected database.

The database comes last. A release that does not build leaves it alone. If the database can't be prepared while the site is
in use, the build fails and the version that is live stays.

## First setup

| Step | Where |
|---|---|
| Connect an empty PostgreSQL 16 or later. Neon works from the dialog. | Vercel → project → Storage |
| Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for Production. | Vercel → project → Settings → Environment Variables |
| Allow the redirect address `https://<your address>/api/auth/callback/google`. | Google Cloud → APIs & Services → Credentials |
| Set `OWNER_EMAIL` to the address you sign in with. | Vercel → project → Settings → Environment Variables |
| Redeploy. | Vercel → project → Deployments |

Until all of it is there, the sign-in page lists what is missing. It names settings and never shows a value.

It can also ask you to **redeploy**. That happens when the database gave its owner a new password, was replaced or is older than the
code. Only a build prepares the database, so open the project in Vercel, choose the latest deployment and press Redeploy. If
the database is only away for a moment, the app says so and goes on by itself.

## What the build does to the database

It creates one login per part of the system and applies the migrations that are missing (schemas `public`, `auth` and `authz`).
The app itself never gets the login that owns the database. A database that contains something else is refused and not
touched.

The passwords of these logins and the three secrets (`BETTER_AUTH_SECRET`, `REVIEW_AUTH_SECRET`, `OUTBOX_SECRET`) are derived from
the password of the connected database, so nobody has to create or copy them. **Changing that password signs everybody
out**, and messages waiting to be sent by email are lost. To avoid both, set the three secrets yourself first.

## Settings

Set these for the Production environment and redeploy.

| Setting | Meaning |
|---|---|
| `APP_ORIGIN` | The address people use, if it isn't the one Vercel gave the project. Requests from other addresses are refused. |
| `OWNER_EMAIL` | The one address that can open an account and create workspaces without an invitation. |
| `ALLOW_PUBLIC_SIGNUP` | `true` lets everybody do that. |
| `RESEND_API_KEY`, `MAIL_FROM` | Both together turn on email: client reviews, registration with a password, confirmation, recovery, invitations by mail. Without them people sign in with Google, an invitation is a link you copy, and the app says that reviews need email. See [Email](#email). |
| `REVIEW_DAYS` | How many days a client’s link works, `7` by default, at most `30`. |
| `REVIEW_REMINDER_HOURS` | When the one reminder goes to a client who has not answered, `48` by default. `0` sends none. |
| `MAX_UPLOAD_BYTES` | The largest picture, `4194304` by default. The platform refuses requests above 4.5 MB, so more than that has no effect. The browser makes larger photos smaller. |
| `STORAGE_LIMIT_BYTES` | What all workspaces together may store, `300000000` by default. Raise it with a larger database plan. Each plan has a limit of its own as well. |
| `SITE_MODE` | `pilot` is what a working deployment uses: the public pages offer the demo and signing in. `public` adds signing up if `ALLOW_PUBLIC_SIGNUP` is `true`. `preview` offers the demo alone. |
| `SUPPORT_CONTACT` | An email address or https page. `/contact` exists only with it. |
| `PLAN_PRICES`, `PRICING_CONFIRMED` | Approved prices, written as `studio=…,agency=…` in whole US dollars per month, and `true`. Before that the pricing page shows no amounts. |
| `PUBLIC_SITE_ORIGIN` | The https address of the website, if it isn't the one Vercel gave the project. It is written into every page, the sitemap and the pictures for shared links. |
| `MARKETING_INDEXABLE` | `false` asks search engines to stay out. Without it a working production deployment lets them in, with a sitemap of the finished pages. |

A setting can't publish something unfinished. Drafts, templates and claims about untested features are left out until the code
says that they are done (`apps/web/src/marketing/content/released.ts`, and `state` in each article). The build
prints how many public pages it made and which mode it used.

## The operator's page

Sign in with the address in `OWNER_EMAIL` and open `/operator`, or choose Server in the workspace menu. It asks once to connect an authenticator app, then for a code.
It shows how the server is doing and what each workspace uses, and there you set plans, close a workspace for a while or open it again. It can't show messages, files or
clients' addresses. A trial ends after 14 days and the workspace becomes read-only until you set a plan. Your own workspaces are exempt.

## Email

ThreadBuz sends through [Resend](https://resend.com). It needs two settings, and if one is missing email stays off and the build says so.

| Setting | Value |
|---|---|
| `RESEND_API_KEY` | A key with permission to send |
| `MAIL_FROM` | A sender on a domain that Resend has verified, such as `ThreadBuz <hello@your-domain.com>` |

**To try it without a domain,** use `ThreadBuz <onboarding@resend.dev>`. Resend then delivers
[only to the address of your own Resend account](https://resend.com/docs/api-reference/errors) and refuses every other one, so you can be your own
client and nobody else’s. Remove both settings afterwards: while they are set, invitations go out by mail instead of giving you a link to copy, and
these mails would be refused.

The free plan sends [100 messages a day and 3,000 a month](https://resend.com/docs/knowledge-base/account-quotas-and-limits). One review takes at
least three: the request, the code and the answer to the team.

**Reminders.** A function that sleeps can’t look at the clock. A reminder that is due goes out with the next request to the site, or with the
daily timer at 4:23 UTC.

**Links in the platform’s log.** A client’s link has its key in its path, because the path survives every mail program. ThreadBuz never writes
it down. Vercel’s own request log shows the paths of requests to members of the Vercel project. A link alone opens nothing: it
takes a code from the client’s mailbox.

## Storage for pictures

Pictures live in the database until all four of `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` are set (`S3_REGION` is `auto` unless given). From
then on new ones go to that private bucket, and older ones are still read from the database. Any S3-compatible service works. It was tested against a stand-in
that checks every signature, not against a real provider.

## Backups

The live site needs a computer that runs `pnpm backup` every night. [Recovery](recovery.md) describes it.

## Going back

In Vercel, open **Deployments**, choose the last good production deployment, then **Instant Rollback**. The free plan can go
back to the deployment directly before the current one.

After a rollback, pushes no longer go live by themselves until you promote a deployment again. The database keeps its newer schema.
Migrations only add things, so the version before one keeps working with it. The other way around, a version that needs
a newer schema than it finds stays closed instead of writing anything.

To undo a release for good, revert the commit on `main`.

## Calls

They work without any setting and cost nothing, because browsers connect directly. Each workspace turns them on under Settings. Some company and mobile
networks block direct connections. For those a relay is needed, for example coturn or a paid service that takes the same kind of login:

| Setting | Meaning |
|---|---|
| `CALL_TURN_URLS`, `CALL_TURN_SECRET` | The relay and the secret it shares with ThreadBuz. Both or none |
| `CALL_RELAY_BYTES` | What may pass through it per workspace and month. 10 GB if not set |
| `CALL_STUN_URLS` | Tells a browser its public address. Cloudflare's free service on Vercel, nothing elsewhere |
| `ENABLE_MEDIA_CALLS=false` | Removes calls |

## Limits of the free plans

Checked in the providers' documentation on 22 and 23 December 2026.

| Limit | What it means here |
|---|---|
| Vercel Hobby is for [personal or non-commercial use](https://vercel.com/legal/terms). | Paying customers need the Pro plan. |
| [360 GB-hours of memory and 4 hours of processor time](https://vercel.com/docs/plans/hobby) a month, at 2 GB per instance. | 180 hours a month in which anybody is connected. After that the project is [paused, and stays paused](https://vercel.com/docs/limits/fair-use-guidelines) until the owner acts. A forgotten tab doesn't count for long, see below. |
| [Connections close after 300 seconds](https://vercel.com/docs/functions/websockets). | The app connects again and catches up. |
| [4.5 MB per request](https://vercel.com/docs/functions/limitations). | Pictures up to 4 MB. Larger ones would have to go directly to file storage. |
| [Timers once a day](https://vercel.com/docs/cron-jobs/usage-and-pricing). | Clean-up also runs after ordinary requests. |
| Neon Free: [100 compute hours](https://neon.com/docs/introduction/plans) per project a month. | 400 hours a month at the smallest size. It sleeps after five quiet minutes. |
| Neon Free: [1 GB of storage](https://neon.com/docs/introduction/plans). Beyond it, writing fails. | Pictures stop at 300 MB in all, so that messages always have room. |
| Neon Free: [5 GB a month](https://neon.com/docs/introduction/plans) may leave the database. Beyond it, the database stops until the next month. | The function remembers the pictures used last, and browsers keep their copies. Move pictures to file storage before a busy team relies on this. |
| Neon Free: [six hours of history](https://neon.com/docs/postgres/backup-restore/history-window). | Not a backup. Take one before you rely on the data. |

**Pictures.** They are stored in the database. A conversation loads a small copy of each, between 8 and 106 KB for our samples. The full picture
loads when somebody opens it.

**Going to sleep.** The function lets go of the database about eleven seconds after the last person has left. The next visitor wakes both.

**Resting.** An open connection keeps the function running, also when nobody is there. So on Vercel the app hangs up once nobody
in the workspace has been active for five minutes, which is about ten minutes after the last input. It says so in a
banner, looks for news after 15, 30, 60 minutes and so on, and connects again with the first movement, touch or key. The number is
`REST_MS` in `apps/server/src/hosting/upkeep.ts`. An ordinary server never asks for it.

## Another host

`pnpm build` makes an ordinary Node server (`pnpm start`) and a worker (`pnpm start:worker`) for any machine with PostgreSQL 16
or later. The server delivers the public pages itself. Put a proxy in front that adds https and compression, and name it in
`TRUST_PROXY`.

## Try the hosted build on your own machine

```bash
pnpm build:vercel
```

The result is in `.vercel/output`. Outside Vercel this never touches a database.
