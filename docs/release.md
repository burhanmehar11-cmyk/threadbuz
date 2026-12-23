# Release record

What was tested before the web release, who looks after what, how to go live and back, and what still needs a person. Commands run
from the root of the repository.

## Test matrix

Section 11 of the [specification](engineering-spec.md), on 23 December 2026.

| Test | Evidence | State |
|---|---|---|
| Tenant separation | `workspaces.test.ts` "never lets one see, name or change anything of the other", `migrations.test.ts`, `search.test.ts`, `files.test.ts`, `pilot.test.ts` | Pass |
| Private room access | `messages.test.ts`, `realtime.test.ts` "stop at the moment someone is taken out" | Pass |
| Delivery | `realtime.test.ts`, `talk.spec.ts`, load test below | Pass, none lost or doubled |
| Read cursors | `messages.test.ts`, `talk.spec.ts` "reading on one device counts on the other", `profile.spec.ts` | Pass |
| Review isolation | `portal.test.ts`, `reviews.spec.ts` | Pass |
| Versions | `reviews.test.ts` | Pass, no doubled decision |
| Files | `files.test.ts`, `pictures.test.ts` | Pass |
| Email | `worker.test.ts`, `pilot.test.ts` | Pass against stand-ins. Not with a real provider |
| Billing | `plans.test.ts` | Pass with a stand-in. No payment is possible |
| Recovery | `recovery.test.ts`, [recovery](recovery.md) | Pass on a small database. Not on the live one |
| Usability | `tests/e2e/ui`, `talk.spec.ts`, axe in the browser suite, website in Chromium, Firefox and WebKit in CI | Pass by machine. A screen reader, real phones and a timed test with people are open |
| Capacity | `pnpm test:load 15` | See below |

## Load

`pnpm test:load 15` on 23 December 2026: a hundred people connected in several workspaces for 15 minutes, sending, reading, uploading and reconnecting.
Four processor cores and 15 GB of memory, shared by the server, the database, the hundred people and a real Chromium.

| Measured | Median | 95 of 100 | 99 of 100 |
|---|---|---|---|
| Sent message confirmed | 9 ms | 10 ms | 14 ms |
| Delivered to the others, 89,900 times | 46 ms | 57 ms | 68 ms |
| Visible in the browser, 909 times | 108 ms | 183 ms | 195 ms |
| Picture of 620 KB stored | 135 ms | 167 ms | 194 ms |
| Everything missed, after a lost connection | 125 ms | 166 ms | 166 ms |
| Load of one core by the server | 12% | 14% | 16% |

4,546 messages sent and 4,546 stored. None was lost, doubled or delivered to somebody of another workspace, and no request failed. The server used up to 492 MB.

It found one fault: 3,000 requests a minute from one address were too few for a busy office of a hundred. The limit is now 15,000. The one per account and
the lower ones for signing in, sending and uploading are unchanged. This is one computer with the database beside it. It says nothing about the free
plans of the hosts, see [hosting](hosting.md#limits-of-the-free-plans).

## Who looks after what

| Task | Who | How |
|---|---|---|
| Going live and back | Burhan Javed | `main` deploys by itself. [Going back](hosting.md#going-back) |
| Nightly backup, monthly restore | Open. Needs a computer that runs every night | `pnpm backup`, `pnpm restore:verify`, see [recovery](recovery.md) |
| Plans, closing a workspace | Burhan Javed | `/operator` on the site |
| An incident | Burhan Javed | [Recovery](recovery.md). Turn off sharing first, keep the history, then look |
| Questions from teams | Open. Needs an address | `SUPPORT_CONTACT` |

## Moving a team here

1. In Slack, a workspace owner exports the public channels as a ZIP file. The people in them should know.
2. Set a plan at `/operator` that has a place for everybody, then invite them. Whoever is a member before the import is put into the channels they had.
3. Under **Preferences → Usage and data**, choose the file. The page shows channels and numbers. Nothing is sent before you confirm.
4. Import a small channel first and look at it. **Take back** removes an import, except messages that somebody has answered since.
5. On the day of the move, export once more and import again. What is there already is skipped.
6. Keep Slack readable for a month. Files, private channels and direct messages stay there.

Rehearsed with a made-up export (`imports.test.ts`, `moving.spec.ts`), not with a real one.

## Before real clients

- [x] A new developer can run the software locally without vendor keys ([setup](setup.md)).
- [x] Two independent browsers complete v1, changes, v2 and approval, and find the receipt later (`reviews.spec.ts`).
- [x] Access control, recovery, capacity, mail failure, retention and billing tests pass.
- [x] The founder sees usage, plans, backup age and failures without reading private chat (`/operator`).
- [ ] A nightly backup of the live database, and one restore of it.
- [ ] A mail provider with a verified domain.
- [ ] A support address, the operator's legal details, and reviewed privacy and terms pages.
- [ ] Approved prices. A paid hosting plan, because the free one is for non-commercial use.
- [ ] A pilot with real teams, see [pilot](pilot.md).
- [ ] A person with a screen reader, and real phones.
