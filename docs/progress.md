# ThreadBuz implementation ledger

## Current handoff

**Works today.** Accounts with email or Google, workspaces, invitations, channels, direct messages, threads, pictures and live messages
between separate people, also through a lost connection. Reactions, pins, saved messages, activity, search, desktop notifications, statuses and profile pictures. Client reviews from a message to an approval, on a server that can send
mail. The public website with its sample walkthrough. Everything runs from one command, see [setup](setup.md).

**Live.** Website and app are at https://threadbuz.vercel.app, deployed from `main`, see [hosting](hosting.md). The owner's standing
instruction of 22 December 2026: finished, tested work goes to `main` without asking first. It doesn't cover spending money, live
payments, mail to real people, domains or legal details.

**Waiting for the owner.** The live site has no mail service, so the app there says that client reviews need one. [Hosting](hosting.md#email) describes
the two settings. It has no nightly backup either: a computer has to run `pnpm backup`, see [recovery](recovery.md). Both come before real clients. No pilot team was contacted.

**Next task** — Nothing is left that can be built and proven on this machine alone. The first unfinished check is M6: evidence from real teams, see [pilot](pilot.md). Also open: a relay for calls (M10, costs money), real phones and a real identity provider (M14), demand for paid help in search (M15). What M8 leaves to people is in the [release record](release.md).

| Stage | State | Evidence required |
|---|---|---|
| M1 | Verified locally and in CI | See below |
| M1.5 | Live. One check needs people | See below |
| M2 | Verified locally and in CI, live | See below |
| M3 | Verified locally and in CI, live | See below |
| M4 | Verified locally and in CI, live | See below |
| M5 | Verified locally. Live needs mail and a nightly backup before real clients | See below |
| M6 | Product side verified locally. Open: interviews, a pilot, buying evidence | [Pilot](pilot.md) |
| M7 | Verified locally with a stand-in provider. No payment is possible | See below |
| M8 | Released. Open: checks that need people, a mail service and a backup computer | [Release record](release.md) |
| M9 | Verified locally, live | See below |
| M10 | Live, verified locally with made-up cameras. Open: a relay, real networks and devices | See below |
| M11 | Verified locally, live | See below |
| M12 | Verified locally, live | See below |
| M13 | Verified locally, live | See below |
| M14 | Verified locally with stand-ins. Open: real devices, a real identity provider, store accounts | See below |
| M15 | Prototype, off by default. Nothing paid is connected and no need for more servers was measured | See below |

## Update after every change

Record date, stage, files changed, commands run, observed outcomes, failing tests, decisions and the exact next task. Never
replace unresolved problems with an assumed pass.

## 24 December 2026 · Client pages, second part

A page can now begin with a ready-made start (a new project, a campaign, a new website) or with the team's questions, steps, links and documents from another client. It can hold documents, which can be taken from a note, and pictures from both sides.
A question can have answers to pick from. Owners and admins choose the logo and the colour of all pages under All reviews, Clients, Logo and colour.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit | `pnpm check` | Pass, 515 unit tests |
| Public pages and sizes | `pnpm check:marketing` | Pass, 24 pages. A client's page loads 86.2 KiB of compressed scripts |
| Server | `pnpm test:integration` | 431 passed |
| Browser, with wide letters | `pnpm test:e2e` | 117 passed |
| Website | `pnpm test:e2e:marketing --project=chromium` | 99 passed |
| The version before on the new database | `pnpm test:integration` at `cafa863` with 0020 | 419 passed, 1 skipped. 2 failed as expected: they compare the exact list of functions the client login may call |

| Required evidence | Test in `tests/integration/client-material.test.ts` |
|---|---|
| Nothing a client wrote reaches another client | begins with a ready-made start or with what another client has, without a word of theirs |
| A note stays inside | shows a document as it was given, whatever happens to the note later |
| A picture is for one client, and its bytes go with it | shows the team’s pictures to this client alone, and keeps no byte of one that was taken away |
| What clients send is checked and counted | takes pictures from the client: cleaned, counted, told in the channel and gone when the team says so; stops at the space of the team |
| Letters on the team's colour can be read | carries the logo and the colour of the team, chosen by owners and admins |

Both sides together: the last test in `tests/e2e/app/clients.spec.ts`. The same limits as in the first part: no real client and no real mail yet.

Rollback: the version before runs on this database, but it can't open a page that holds a document or a picture. Nothing is lost, and the page opens again with this version.

## 24 December 2026 · Client pages

The owner asked for this. Each client can get one page: next steps, news, links, questions to answer, messages, and the reviews that went to their mailbox. The team sets it up under
All reviews, Clients. A client opens it with a link and a code, without an account. What they write arrives as a line in the channel chosen for the page.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit | `pnpm check` | Pass, 515 unit tests |
| Server | `pnpm test:integration` | 422 passed |
| Browser, with wide letters | `pnpm test:e2e` | 116 passed |
| Website | `pnpm test:e2e:marketing --project=chromium` | 99 passed |
| The version before on the new database | `pnpm test:integration` at `461da4d` with 0019 | 410 passed, 1 skipped. 2 failed as expected: they compare the exact list of functions the client login may call, and there are three new ones |

| Required evidence | Test in `tests/integration/clients.test.ts` |
|---|---|
| The link alone opens nothing | opens with the mailbox and never with the link alone |
| Nothing internal appears | shows the reviews that went to this mailbox, and takes the decision there |
| Closing works at once | closes at once: for one mailbox, for everybody, with the channel’s sharing and with the archive |
| Who sees and changes it | is there for whoever reads its channel, and is changed by those who may ask clients |
| Nothing arrives twice | shows what the team put there, and brings answers and messages to one channel |
| The client's login reads no table | keeps the client’s login away from every table |

Both sides together, on a wide screen and a phone: `tests/e2e/app/clients.spec.ts`. Pictures: `docs/evidence/client-pages/`.

**Not checked.** A real client and real mail. The live site has no mail service yet, so nobody can be let in there: the team can prepare a page, and the app says what is missing.

Rollback: the version before runs on this database. It doesn't show pages, and what clients wrote stays in the channel.

## 23 December 2026 · M14 and M15 · Devices, company sign-in and short answers

**Notifications on a device.** Preferences → Notifications → "Notify this device while ThreadBuz is closed". It works in browsers and in the installed app; an
iPhone needs the installed app. The lock screen says that there is something new, and only on request who wrote and where. What was written is never sent.
Quiet hours and muted conversations count. A touch opens the place. Signing out or ending a session silences the device in the same moment.

**Company sign-in.** Settings → Access. An owner connects a service that speaks OpenID Connect, tries it, and only then can require it. It is a second door in
front of one workspace, not another way into an account. Colleagues of the owner's own domain can join by themselves, within the seats.

**Rules and record.** Two-step sign-in for everybody, exports for owners only, and a table of what was done for an audit.

**Short answers.** With `ASSIST_DRIVER=local`, a search can show the sentences that say most. This picks sentences and uses no AI model. It is off on every server and in
every workspace until somebody switches it on, and capped per month.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests, public pages | `pnpm check`, `pnpm check:marketing` | Pass. 24 pages |
| Integration | `pnpm test:integration` | 413 passed |
| Browser, with wide letters | `pnpm test:e2e` | 114 passed |
| Website | `pnpm test:e2e:marketing --project=chromium` | 99 passed |
| The version before on the new database | `pnpm test:integration` at `ca3166e` with 0017 and 0018 | 393 passed, 1 skipped |

| Required evidence | Where |
|---|---|
| Lock-screen privacy | `push.test.ts`: opens what was sent as a browser would. Only names where wanted, never the text, always the same size |
| Session revocation | `push.test.ts`: signing out, ending other sessions, another account on the same device, removal from the workspace |
| Encryption | `push.test.ts`: the published example of RFC 8291, and the signature of the sender |
| Company sign-in can't be gone around | `access.test.ts`: every kind of request is refused; wrong signature, audience, issuer, nonce, age, person and session |
| Nobody joins by accident | `access.test.ts`: other domains, open mail services, removed people, no free seat |
| Chat works without short answers | `assist.test.ts`: off, failing and without a service |
| An answer respects current permissions | `assist.test.ts`: only what this person reads is sent; a message deleted meanwhile takes its sentence with it; nothing is kept |
| Unit costs | `assist.test.ts` counts characters and cost before sending. The local one costs $0. A paid one has no price here because none was chosen |
| Cross-node replay | `realtime.test.ts`: two servers share one database; one stops, and the other hands over what came meanwhile, in order |

**Measured need for scale.** The load test of M8 (15 minutes, 4,546 messages, none lost) used at most 14% of a processor (p95) and 492 MB, and delivered 95% within 57 ms. So read
copies, a shared transport and a second region stay unbuilt. Signals already go through PostgreSQL, so a second server needs no new part.
A fresh backup with 0017 and 0018 was restored and compared: 205 rows in 73 tables, same content, 1.6 s (`pnpm backup`, `pnpm restore:verify`, sample data).

**Not checked.** A real phone, a real push service, Safari. A real identity provider: the tests use a stand-in that checks what a real one checks. SAML, SCIM and apps
from the stores don't exist; the stores need paid developer accounts and people who ask for it. On a sleeping hosted site a notification goes out with the next request.

## 23 December 2026 · M13 · Apps and workflows

Owners and admins connect programs of their own under Settings, Apps. A program writes messages, is sent new ones, or answers a command after a slash, in the channels chosen for it. Workflows welcome people and make tasks without a program.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit | `pnpm check` | Pass |
| Server | `pnpm test:integration` | 394 passed |
| Browser | `pnpm test:e2e --trace off` | 110 tests passed over two runs. The first full run had 108 of 110: the test server had used its 100 mails of the day. With a larger allowance the rest passed |
| Website | `pnpm test:e2e:marketing --project=chromium` | 99 passed |
| Previous release on the new database | its own integration tests with `0016` | 383 passed, 1 skipped |

| Required evidence | Test in `tests/integration/apps.test.ts` |
|---|---|
| Signature | gets each new message once, signed, and never its own |
| Duplicates | writes under its own name, once for each key; is asked again after a failure, with the same number |
| Scope boundaries | can only be connected by owners and admins, to conversations they can read themselves |
| Revocation | hears nothing more once it is removed, switched off, or the message is gone |
| Rotation | gets new keys: the token changes at once, the secret with a day of both |
| Redacted log | answers a command in the channel where it was asked |
| No way into the server's network | never leads into the network of the server |

Pictures: `docs/evidence/M13/`. Changed: `0016_apps.sql`, `packages/contracts/src/apps.ts`, `apps/server/src/{routes/apps,worker/apps,lib/outgoing}.ts`, `apps/web/src/pages/workspace/Apps.tsx`.

Not done: no request was sent to a real outside service; the tests use a small program on this machine. Calendar and code integrations wait for a request. On the hosted site, which sleeps, a repeated delivery goes out with the next visit.

Rollback: the previous release runs on this database. It shows messages of apps under the name of the person who connected them, and nothing is sent to apps.

## 23 December 2026 · M12 · Guests from other companies

**Built.** `0015_guests.sql`: company, last day and chosen channels on invitations and memberships, and the rules for what a guest may see.
Server: a list of the requests that guests may make (`openToGuests` in `http/route.ts`), everything else is closed. Presence is filtered for them. App: invitation, Settings → Members → Guests, company beside every name, "With Acme" at the top of a channel.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| Integration | `pnpm test:integration` | 382 of 384 in the full run. Two expected the answer without its new field. Corrected, and passed |
| Browser, with wide letters | `pnpm test:e2e` | 108 passed |
| Website in Chromium | `pnpm test:e2e:marketing` | 99 passed |
| The previous version on the new schema | its own integration suite | 378 passed, 1 skipped |

| Required evidence | Test in `guests.test.ts` |
|---|---|
| Two companies see only selected rooms | "know the chosen conversations and the people in them, and nothing else" |
| Disconnection ends file, socket, index and notification access | "lose everything the moment their company is disconnected" |
| The end by date | "lose access when their last day is over, before anything tidies up" |

The channel belongs to one workspace. The partner's people join with their own account and switch between workspaces. Joining two workspaces through one channel is not part of this.

## 23 December 2026 · M11 · Notes, tasks and links

**Built.** `0014_notes_and_tasks.sql`: notes with a hundred earlier versions, tasks with a list, a person, a day and the message they came from, links at the top of a conversation.
Server: `routes/content.ts`, also in the export. Shared: `mergeText` in `contracts/src/content.ts`. App: `Content.tsx`, `data/content.ts`, search for notes and tasks.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| Integration | `pnpm test:integration` | 379 passed |
| Browser, with wide letters | `pnpm test:e2e` | 106 of 107 in the full run. The other one read an older code from the test mailbox. Corrected, and passed on its own |
| Website in Chromium | `pnpm test:e2e:marketing` | 99 passed |
| The previous version on the new schema | its own integration suite | 373 passed, 1 skipped |

| Required evidence | Test |
|---|---|
| Two editors end with the same text, or are asked | `content.spec.ts` in two real browsers, `content.test.ts` (unit) with 400 random pairs, [picture](evidence/M11/conflict.webp) |
| Deleted and private content stays out of search | `content.test.ts` "stay with the people of their conversation, also in search" |
| Source deleted, person removed, channel archived | `content.test.ts` "come from a message", "can be read but not changed" |

## 23 December 2026 · M9 and M10 · Planning, groups and calls

**Built.** `0012_planning.sql`: group conversations of up to nine people, folders, kept searches, drafts on the server, messages and reminders for later.
`0013_calls.sql`: calls, who is in them, what browsers tell each other to connect, the traffic of a relay, and sound files. Server: `routes/planning.ts`, `routes/calls.ts`,
`files/sounds.ts`, the job `scheduled.due`. App: `planning.tsx`, `Unread.tsx`, `Calls.tsx`, `data/call.ts`, `room/Sound.tsx`. Channels could already be archived, and notifications are set on each device.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| Integration | `pnpm test:integration` | 374 passed |
| Browser, with wide letters | `pnpm test:e2e` | 105 passed |
| Website in Chromium | `pnpm test:e2e:marketing` | 99 passed |
| The previous version on the new schema | its own integration suite | 359 passed, 1 skipped |

| Required evidence | Test |
|---|---|
| Sent once across restarts of the worker, and at the right hour when clocks change | `planning.test.ts` "go out once", "follow the clock on the wall" |
| No reminder and no old link for somebody who was removed | `planning.test.ts` "remind the person who asked" |
| Three participants, camera, screen, stopping it, a moment without network | `calls.spec.ts`, three real browsers, [picture](evidence/M10/call.webp) |
| Refused microphone, removal during a call, a vanished browser, a full call | `calls.spec.ts`, `calls.test.ts` |
| Traffic of the relay is counted and capped by month | `calls.test.ts` "offer a relay" |
| Nothing is recorded | There is no code that could. Sound and pictures never reach the server |

Found by the tests: a message that couldn't be sent and was moved to the same minute again never went out.

**Not checked.** A real relay (`CALL_TURN_URLS`, costs traffic), so some company networks will not connect. Real cameras, phones, a change from Wi-Fi to mobile. Safari and Firefox.
A media server for larger calls is not built. It would cost money each month, and four people don't need one.

## 23 December 2026 · M8 · Web launch

**Built.** `0011_imports_and_leaving.sql`: imported messages, taking an import back, closing an account. App: `Import.tsx` with `lib/slack.ts` and `lib/unzip.ts`,
a page to close one's account, a web app manifest with icons. `pnpm test:load`. The [release record](release.md) holds the test matrix, owners, going live and back.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| Integration | `pnpm test:integration` | 360 passed |
| Browser, with wide letters | `pnpm test:e2e` | 101 passed |
| Website in Chromium | `pnpm test:e2e:marketing` | 98 passed, 1 counted the questions before one was added. Corrected |
| The previous version on the new schema | its own integration suite | 355 passed, 1 skipped |
| Load | `pnpm test:load 15` | Within the targets, see [release record](release.md#load) |

| Required evidence | Test |
|---|---|
| Import of a synthetic export: dry run, duplicates, summary, taking it back | `imports.test.ts`, `moving.spec.ts`, [picture](evidence/M8/import.webp) |
| Closing an account, refused for the only owner | `imports.test.ts` |
| Restore and rollback | `recovery.test.ts`, the previous version on the new schema |

**Not checked.** An export from a real Slack workspace, installing on a real phone, a screen reader, a restore of the live database.

## 23 December 2026 · M6 and M7 · Numbers, plans and the operator's page

**Built.** `0010_plans_and_measures.sql`: measures of reviews with a switch to share them, states and changes of plans, a journal of payment messages, and the operator's functions.
Server: `billing/provider.ts`, `billing/webhook.ts`, `routes/operator.ts`, `routes/data.ts`. App: `Plan.tsx`, `lib/plan.ts`, `pages/operator/Operator.tsx`, first steps for new owners.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass, 482 unit tests |
| Integration | `pnpm test:integration` | 356 passed |
| Browser, with wide letters | `pnpm test:e2e` | 98 passed |
| Website in Chromium | `pnpm test:e2e:marketing` | 99 passed |
| The previous version on the new schema | its own integration suite | 347 passed, 1 skipped |

| Required evidence | Test |
|---|---|
| Duplicate, forged, changed, old and reordered payment messages change nothing they shouldn't | `plans.test.ts`, "payments" |
| Failed renewal, grace, read-only, late payment, cancellation, a renewal nobody reported, a smaller plan | `plans.test.ts`, "payments" |
| The operator needs the second step and a reason, and sees no words or addresses | `plans.test.ts`, "the operator’s page" |
| Trial, request, grant, the approval flow by keyboard and on a small phone | `plans.spec.ts` |

**Not checked.** A real payment provider. Interviews, a pilot and buying evidence are missing, so M6 stays open.

## 23 December 2026 · M5 closed · Safety for real clients

**Built.** A daily mail budget with a reserve for signing in (`0009_pilot_safety.sql`, `worker/jobs.ts`). Two-step sign-in with recovery codes (`TwoStep.tsx`,
`SignIn.tsx`, `routes/accounts.ts`). Usage, history, export and deletion of a workspace (`services/data.ts`, `Data.tsx`). Pictures in an S3-compatible bucket
(`files/s3.ts`). Sealed backups and a verified restore (`src/backup/`). Commands for the operator (`cli/operator.ts`). [Recovery](recovery.md) for emergencies.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass, 480 unit tests |
| Integration | `pnpm test:integration` | 348 passed |
| Browser, with wide letters | `pnpm test:e2e` | 94 of 96 passed. The other two were races in the tests, corrected, and their files passed again |
| Website in Chromium | `pnpm test:e2e:marketing` | 96 of 99 passed. The other three expected the export page to be missing, corrected, and their files passed again |
| Timed backup and restore of the sample database | `pnpm backup`, `pnpm restore:verify` | 0.7 s and 1.0 s for 193 rows and 2 pictures, everything equal. A large database was not timed |
| The previous version on the new schema | its own integration suite | 337 passed, 1 skipped |

| Required evidence | Test |
|---|---|
| Restore of database and files, damaged and incomplete copies, forgetting deleted workspaces, no letters | `recovery.test.ts` |
| Mail outage, daily limit, no duplicates | `pilot.test.ts`, "mail" |
| Denied access to usage, history, export and a deleted workspace, by strangers, members and former managers | `pilot.test.ts`, `workspaces.test.ts`, `portal.test.ts` |
| Plan limits and parallel uploads | `files.test.ts`, `reviews.test.ts`, `workspaces.test.ts` |
| Storage that fails or refuses | `apps/server/test/storage.test.ts` |

**Not checked.** A real mail provider, a real bucket, a restore of the live database, and four hours of work with a database of realistic size. The live site has no
separate staging: `main` is production, on the owner's wish. A release is rehearsed on a local build and the previous version is tested on the new schema instead.

## 23 December 2026 · M4 closed · Search, notifications, profiles and the keyboard

**Built.** Search through messages, files and reviews with filters for conversation, person and date (`0007_search.sql`, `services/search.ts`,
`lists/Search.tsx`). Desktop notifications with sound and quiet hours, "Mark unread", a status with an end, a time zone and a profile
picture (`0008_profiles.sql`, `services/inbox.ts`, `data/alerts.ts`, `lib/alerts.ts`, `dialogs.tsx`, `Settings.tsx`). Arrows and single keys for every
command of a message (`Timeline.tsx`, `MessageItem.tsx`). The website now lists these as available (`content/features.ts`, `released.ts`).

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass, 474 unit tests |
| Integration | `pnpm test:integration` | 338 passed |
| Browser, with wide letters | `pnpm test:e2e` | 94 passed |
| Website in Chromium | `pnpm test:e2e:marketing` | 99 passed, after one fix: a short part of the home page could stay invisible at the lower edge |
| The previous version on the new schema | its own integration suite | 296 passed. 1 expected difference: channels now start with "Mentions only" |
| Upgrade of a filled sample database | `pnpm db:migrate` | Applied |

| Required evidence | Test |
|---|---|
| Every command by keyboard and pointer | `profile.spec.ts`, `marks.spec.ts`, `tests/e2e/ui/shell.spec.ts` |
| Room-specific search, nothing for strangers and removed members | `search.test.ts`, `search.spec.ts` |
| Reading only moves forward, unread marks stay in one browser | `messages.test.ts`, `profile.spec.ts` |
| Drafts by conversation and account, account switching | `everyday.spec.ts`, `visitors.spec.ts` |
| Muted alerts | `profile.test.ts`, `profile.spec.ts` |
| Thread recovery, offline, duplicate actions in two browsers | `talk.spec.ts`, `marks.spec.ts`, `activity.test.ts` |
| No duplicate direct messages | `messages.test.ts` |

**Fault found and fixed.** A request containing a zero character led to an error 500. It is refused as invalid now.

**Known limits.** Notifications come from an open tab, not from a closed browser, and phones don't get any. On the free hosting they can be late when
the page has been resting. Notifications in the tests are recorded by a stand-in for the browser's own window. Drafts stay in a browser whose session
was ended from another device, and only the same account sees them in the app. Not checked: a screen reader and physical phones.

**Rollback.** The previous version runs on the new schema, so rolling back the deployment is enough. Pictures: `docs/evidence/M4`.

## 23 December 2026 · M4 · Reactions, pins, saved messages, activity and threads

**Built.** Reactions, pins for everybody in a conversation, a private list of saved messages, mentions that are stored and reach the person
who was named, threads somebody follows, and the pages Activity, Threads, Later, DMs and Drafts with their numbers in the menu. Whoever names
a person outside the channel is told so and can add them; the mention is then waiting for the new member.

**Where.** `packages/db/migrations/0006_everyday_messaging.sql`, `packages/contracts/src/activity.ts`, `apps/server/src/services/{marks,threads,inbox}.ts`,
`apps/server/src/routes/activity.ts`, `apps/web/src/data/{marks,lists}.ts`, `apps/web/src/pages/workspace/lists`.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| PostgreSQL and server | `pnpm test:integration` | 298 passed in 15 files, 34 of them in `activity.test.ts` |
| App and interface in a browser | `pnpm test:e2e` | 89 passed, five of them in `marks.spec.ts` with two or three separate browsers |
| Update of a database with content | The sample workspace of the version before | Pass, one migration |
| Going back | The version before with the new database schema | Pass, 263 of its tests, one skipped without a web build |

**Failures found and fixed.** Two foreign keys had no index, which the schema test noticed. The number on a menu button was read out twice.

**Known limits.** Mentions written before this version are not highlighted, because they were never stored.

## 23 December 2026 · Fix · Signed out after changing the password

The browser in which somebody changed the password was sometimes signed out as well: a late answer to an earlier request deleted the new
session cookie. The server no longer deletes the cookie of an unknown session. Found by CI, fixed and live the same day. The live site has no
passwords, only Google, so nobody could meet it there.

## 23 December 2026 · M3 · Client reviews · closed

The rest of M3: work goes from a message to a client outside, comes back with a decision, and nothing else leaves the conversation.

**Built.** Somebody opens the menu of a message, chooses "Request review", sees exactly what the client will see, and sends it to one mailbox.
The client opens the link, proves the mailbox with a code, looks at one title, one picture and one caption, and approves or asks for a change.
The answer appears in the thread, in the list of all reviews and in a letter. The next version starts as a copy, and the one before it
can no longer be decided on. Receipts, reminders, due dates, clients with their place in the plan, and a switch that stops all sharing at once.

**Where.** `packages/db/migrations/0005_client_reviews.sql`, `packages/contracts/src/reviews.ts`, `apps/server/src/services/reviews.ts`,
`apps/server/src/routes/reviews.ts` (team), `apps/server/src/routes/portal.ts` and `apps/server/src/auth/reviewer.ts` (client),
`apps/server/src/worker/jobs.ts`, `apps/server/src/mail/templates.ts`, `apps/web/review.html` with `apps/web/src/review` (client's page),
`apps/web/src/pages/workspace/reviews`, `apps/web/src/lib/reviews.ts`, `apps/web/src/data/reviews.ts`.

**Evidence the milestone asks for.** Pictures of the sample creative on its way: [docs/evidence/M3](evidence/M3).

| Evidence | Test |
|---|---|
| The sample creative goes through a change request and an approval | `tests/e2e/app/reviews.spec.ts`: work goes to a client, comes back with a change, and the next version is approved. Three browsers, real letters |
| Expired, forwarded, withdrawn and replaced links fail | The same file: a link opens for its mailbox alone and stops when the team says so. `tests/integration/portal.test.ts` tries each one against every address |
| Two decisions at the same moment leave one | The same file: two answers to the same version at the same moment. `portal.test.ts` also races them against withdrawing and replacing |
| Private text never leaves the channel | The journey keeps everything the client's browser and mailbox ever receive and searches it for the message, the file name and the names of the team. `portal.test.ts` does the same with every answer of the server, and with its log |
| Codes run out, and can't be guessed or used to fill a mailbox | `portal.test.ts`: five wrong tries, ten minutes, limits per link, mailbox and workspace |
| The client's login reaches nothing else | `portal.test.ts` and `tests/integration/migrations.test.ts`: no table of a workspace, no address of the team |
| One reminder, and none after a decision | `portal.test.ts`: a reminder |

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass, 458 unit tests in 28 files |
| PostgreSQL and server | `pnpm test:integration` | 262 passed in 14 files |
| App in a browser | `pnpm test:e2e` | 48 passed for the app, 36 for the interface, and no warning from the server. The ten review tests also three times in a row |
| Website in a browser, three releases | `pnpm test:e2e:marketing` | 99 passed in Chromium |
| Finished pages | `pnpm build`, `pnpm check:marketing` | Pass, 24 pages. The client's page loads 79.8 KiB of compressed scripts, the limit is 100 |
| Hosted build | `pnpm build:vercel`, then a local emulator with a stand-in for the mail provider | Pass. The whole journey, and without a mail service the app says what is missing |
| Update of a database with content | The version of this morning, then this one, on the same database | Pass. One migration, earlier messages and pictures are there |
| Going back | The version of this morning with the new database schema | Pass, 192 of its 195 tests. The other three only count the migrations. It shows decisions as plain lines in the thread |

**Failures found and fixed.** Most of them by the new browser tests.

| Problem | Cause |
|---|---|
| A click on "Prepare version 2" could land on "Receipt" | A request opened with an outdated copy and swapped its buttons a moment later. It now waits for the answer when it knows that the copy is old |
| After sending, a request could look like a draft again | An older answer was still on its way and arrived last |
| A draft that a colleague had changed ended in "Something went wrong" | The app hides the text of errors it doesn't know. It now says what happened |
| A discarded draft stayed on a colleague's screen | A cached copy won over "not found" |
| "Preview" led to the second field with a mistake instead of the first | The order of the server's answer was used, not that of the form |
| With a mail key and no sender address, every letter would have failed | Mail now counts as set up only with both |
| The client's page loaded a third more than it needed | Three names of headers stood in a file with all the rules for accounts |
| The server tests failed by chance | Each small question to the database kept a connection for half a minute. At 200 it was full. The peak is 87 now |

**Going back.** Migration `0005_client_reviews.sql` only adds things. Requests that are out can't be answered while the older version runs.

**Not checked.** A letter through a real mail provider, and how it looks in Outlook, Gmail and Apple Mail. A session with a screen reader, and a
physical phone. Nobody outside the project has tried it. Real clients wait for the safety work of M5.

## 23 December 2026 · M3 · Pictures in chat · first part

The first work item of M3: private storage for pictures. Client reviews will keep their own copies in the same place.

**Built.** People attach pictures with a button, drop them on a conversation or paste them. PNG, JPEG and WebP, up to ten per message, 10 MB each on an
ordinary server and 4 MB on the hosted one, where the browser makes larger photos fit. They show progress and can be tried again, open
in full, can be saved, and are found again under Files, per conversation and for the workspace.

**Where.** `packages/db/migrations/0004_files.sql`, `packages/contracts/src/files.ts`, `apps/server/src/files`, `apps/server/src/services/files.ts`,
`apps/server/src/routes/files.ts`, `apps/web/src/data/attachments.ts`, `apps/web/src/room` (`Composer.tsx`, `DropArea.tsx`, `Lightbox.tsx`,
`MessageItem.tsx`), `apps/web/src/pages/workspace/Files.tsx`.

| What the plan asks for | Test |
|---|---|
| Only real pictures, without place, camera or hidden content | `apps/server/test/pictures.test.ts` |
| No picture without permission, not even for the owner of the workspace | `tests/integration/files.test.ts`: stay inside their workspace and their conversation |
| Parallel uploads can't get past the limit | The same file: take no more space than the plan has, however many arrive at once |
| Duplicate, interrupted and refused uploads leave nothing behind | The same file. After each case the stored objects are compared with the rows |
| Everything on both stores, and on several hosted instances | Every case runs with the folder and with the database. `tests/integration/hosted.test.ts` |
| Attach, drop, paste, look, find, with separate people | `tests/e2e/app/pictures.spec.ts` |

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| PostgreSQL and server | `pnpm test:integration` | 195 passed in 12 files |
| App in a browser | `pnpm test:e2e` | 38 passed for the app, 36 for the interface, and no warning from the server |
| Website in a browser, three releases | `pnpm test:e2e:marketing` | 99 passed in Chromium, and in CI also in Firefox and WebKit |
| Finished pages | `pnpm build`, `pnpm check:marketing` | Pass, 24 pages |
| Hosted build | `pnpm build:vercel`, then a local emulator | Pass. A photo of 15.7 MB is made to fit, arrives and is seen by a second person |
| Going back | The version of 22 December with the new database schema | Pass, 150 of its tests. Three others only count the migrations |

**Failures found and fixed.**

| Problem | Cause |
|---|---|
| Stored pictures came back damaged | The database driver's binary mode changes bytes. Pictures now travel as text, and a test compares every byte |
| Every picture put a warning in the log | Fastify waits for an answer that was already on its way. The browser tests now fail when the server warns |
| A notice covered the message box and took its clicks for eight seconds | Notices let clicks through now, and trouble with a picture is told inside the message box |
| "Show in conversation" stayed on the list of files | The conversation was open already, so nothing changed. A followed link now shows the messages |
| Somebody who signed in after a session had ended by itself could have met data of the person before | Only signing out cleared it. Now a different person does too |
| One object that could not be removed kept all others from being cleared away | The job stopped at the first failure |

**Going back.** Migration `0004_files.sql` only adds things. The version before it keeps working with the newer schema and doesn't show pictures.

**Not checked.** Pictures from a real phone camera, and many large uploads at the same time.

## 22 December 2026 · M1.5 · New home page and sign-in pages

The owner found the first version too plain and asked for a detailed, colourful page with movement, following pumble.com in structure,
a better sign-in page, real faces instead of drawn ones, and only accurate claims. Live since 22:59 UTC.

**Built.** The home page (`apps/web/src/marketing/pages/home.tsx`, `home-scenes.tsx`, `styles/home.css`) with an opening example that plays a
campaign once and then waits, live examples for each feature, a list of what works today, day and night on two devices,
privacy rules, sample projects, comparisons, guides and twelve questions. One picture for all account pages
(`apps/web/src/pages/account/Scene.tsx`). New pictures for shared links. Three articles published. Search engines may list 17 pages.

**Claims.** Every line under "What your team can use today" names a test, and `apps/web/test/marketing/features.test.ts` fails if that test is
missing or skipped, or if something unfinished is claimed. The questions on the page and the data for search engines come from
one file.

| Check | Command | Result |
|---|---|---|
| Lint, types, unit tests | `pnpm check` | Pass |
| Website in a browser, three releases | `pnpm test:e2e:marketing` | 99 passed in Chromium, 98 in Firefox and 98 in WebKit, one skipped in each |
| App in a browser | `pnpm test:e2e` | 70 passed |
| PostgreSQL and server | `pnpm test:integration` | 154 passed in 11 files |
| Finished pages | `pnpm build`, `pnpm check:marketing` | Pass, 24 pages. The home page loads 80.7 KiB of compressed scripts, the target is 160 |
| Hosted build | `pnpm build:vercel`, then a local emulator | Pass, 20 public pages |
| Speed of `/` in the lab, medians of three runs, profile as below | Lighthouse 13.9.1 | 100 in all four categories, LCP 1.06 s, TBT 0 ms, CLS 0 |
| Live site | A browser on desktop and phone size | Home page loaded in 1.0 s, no errors, every address as expected |

**Failures found and fixed.** On phones the chapter buttons had no name for screen readers. Without scripts the opening section covered the
menu. In Safari's engine a section that was still sliding in kept the page from scrolling to the control that had the focus, so somebody using the
Tab key lost sight of it. A receipt line started with a dot.

**Not checked.** The points listed as pending below still are.

## 22 December 2026 · M2 · Closed

**What the phase asked for, and where it is proven.** All of it runs with separate accounts in separate browsers, against the real
server and PostgreSQL.

| Evidence required | Test |
|---|---|
| Two browsers exchange posts and recover after a lost connection | `tests/e2e/app/talk.spec.ts`: two people talk, one loses the network, nobody loses a message. Also a lost confirmation, a server in trouble, and no live connection at all |
| An unrelated person and a removed member can't read, search or subscribe | `talk.spec.ts`: a removed member and a stranger get nothing. `tests/integration/workspaces.test.ts`, `realtime.test.ts`: every address and every signal. There is no search yet, so M4 repeats this for it |
| Messages survive a restart of PostgreSQL | `tests/integration/managed.test.ts`: the plug is pulled and every message is kept. Runs on PostgreSQL 16, 17 and 18 |
| Verification, recovery, revocation, sign-out with captured mail | `tests/e2e/app/accounts.spec.ts`, `tests/integration/accounts.test.ts` |

**Failures these tests found.** All fixed, all live.

| Problem | Cause |
|---|---|
| The open tab of a removed member kept old messages on the screen for seconds | It asked again and again instead of closing the workspace |
| A conversation could miss a message until the next one came | Two answers of the server crossed |
| A tab asked about 750 times a second who is signed in | The answer "nobody" triggered the question again |
| Changing a password could sign the person out who changed it | The old session ends before the next cookie arrives. All tabs of a browser now wait for it |
| An invitation "wasn't valid" after confirming an address in its tab | The value of the confirmation link was taken for the invitation |
| Somebody who is here looked away | Two changes of one person reached the database in the wrong order |
| While the database was away, a new tab stayed on "Can't connect" until somebody pressed the button | Nothing looked again. The app now says that the server is in trouble and goes on by itself |
| The hosted function never slept | `greatest(0, NULL)` is 0 in PostgreSQL, so "nothing queued" looked like "due now" |
| Conversations jumped while pictures loaded | No space was reserved for them |

**Not checked.** A completed sign-in with a real Google account. Load with many people at once. Both belong to M5.

## 22 December 2026 · M1.5 · Public website

The owner inserted this phase and supplied the texts. The checklist is [M1.5](milestones/M1.5.md). The numbers below are from its first
version, before the new design.

**Built.** 24 pages and a real 404, rendered to HTML at build time (`apps/web/src/marketing`, `apps/web/site`): `/`, `/demo`, `/pricing`,
`/features` with four pages, `/compare` with four pages, `/resources` with the checklist and export help, `/blog` with three
articles, `/contact`, `/privacy`, `/terms`, `/status`. The app moved from `/` to `/open`. The server and the Vercel build deliver the
pages with the same headers and redirects (`apps/server/src/http/site.ts`, `apps/server/src/hosting/vercel-routes.ts`).

**What each kind of release contains.** The build decides, and nothing in a browser can change it.

| Release | Pages | For search engines |
|---|---|---|
| On this machine | 24, drafts and templates marked | 0 |
| Hosted, before signing in works | 15 | 0 |
| Hosted, invitation only. This is what is live | 20 | 17 |
| Simulated launch with made-up prices | 21 | 19 |

**Commands and results.** Linux container, Node 24, 4 cores.

| Check | Command | Result |
|---|---|---|
| Lint and types | `pnpm lint`, `pnpm typecheck` | Pass |
| Unit tests, all | `pnpm test` | 287 passed in 14 files |
| Unit tests of the public site alone | `pnpm test:marketing` | 209 passed in 7 files |
| Build and scan of the finished pages | `pnpm build`, `pnpm check:marketing` | Pass, 24 pages. The homepage loads 74.6 KiB of compressed scripts, the target is 160 |
| Browser tests of three releases | `pnpm test:e2e:marketing` | 86 passed in Chromium, and in CI also in Firefox and WebKit |
| App in a browser, including visitors with real accounts | `pnpm test:e2e` | 40 passed |
| PostgreSQL and server | `pnpm test:integration` | 121 passed in 8 files |
| Hosted build with a fresh managed database and a stand-in for Google | `pnpm build:vercel`, then a local emulator of the platform | Pass. Public pages never call the function |

**Speed in the lab.** Lighthouse 13.9.1, medians of three runs, emulated Moto G Power, slow 4G (150 ms, 1638 kbit/s), processor
slowed four times, headless Chromium 159, launch build. These numbers say nothing about real visitors.

| Page | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |
|---|---|---|---|---|---|---|---|
| `/` | 100 | 100 | 100 | 100 | 0.76 s | 0 ms | 0 |
| `/pricing` | 100 | 100 | 100 | 100 | 0.76 s | 0 ms | 0 |
| `/demo` | 100 | 100 | 100 | 69, because the page asks not to be listed | 1.36 s | 0 ms | 0 |

**Looked at by eye.** All pages at 390 or 1024 pixels, and the homepage, menu, demo, pricing and the longest comparison also at 320, 768 and
1440 pixels and at 200% zoom. Pictures of the invitation-only release: [docs/evidence/M1.5](evidence/M1.5).

**Failures found and fixed.** Header buttons broke onto two lines at 1024 pixels. The breadcrumb started a line with its slash at 320 pixels.
A long draft label touched the edge of the screen. An open header menu stayed open when the keyboard moved on. The step
line of the demo hid under the header. `/index.html` was a second address of the homepage. A header named a feature
that browsers don't know, which printed an error on every page. An idle worker kept itself awake.

**The walkthrough is a sample.** It runs in the visitor's browser with invented people and proves nothing about real reviews. Those
come with M3. Messages between real accounts are tested separately, against the server and the database.

**Pending, with what is missing.**

| Check | Needs |
|---|---|
| Timed usability test: explain the product, try a revision, find the approved wording, understand the price | People who have never seen it |
| Screen reader session, physical phones | Devices |
| Microsoft's plan page | A person who opens it. It refuses automated reading, so its claims were compared through a search index |
| `/contact` | A support address |
| Privacy notice and terms | The operator's name and address, the database provider, a legal review |
| Prices | The owner's approval |
| Domain, search consoles, sharing cards on real networks | The owner's own accounts |

## 22 December 2026 · Accounts, chat and hosting · first part of M2

**Built.** Sign-up with a confirmed address, sign-in with a password or Google, recovery, sessions, workspaces, invitations, roles,
public and private channels, direct messages, durable messages with ordering and repair after a lost connection, the mail
worker, and the login and workspace pages. The checks are in the section that closes M2 above.

**Deployed.** The owner set up a Vercel project, a database and Google credentials, and asked for production deployments only.

| Problem | Cause | Fix |
|---|---|---|
| First deployment failed with `STATIC_BUILD_NO_OUT_DIR` | Vercel looked for a folder named `public` | The project writes Vercel's output format itself |
| Second deployment failed in the license check | Vercel restores packages without pnpm's store | The check reads the installed packages. CI builds once without a store |
| A hidden sidebar had no visible way back | Only a shortcut and a menu item existed | A "Show sidebar" button at the top left |

**Not checked.** Nobody has reported a completed sign-in with a real Google account. The sign-in was tested with a stand-in for Google.
Row counts, speed and limits of the live database are unknown to this repository.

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
