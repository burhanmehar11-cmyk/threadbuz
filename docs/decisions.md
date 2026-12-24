# Decisions

Short records of choices that are not obvious from the code, grouped by milestone.

## Foundation (M1)

**One TypeScript application, no build step for development.** Node runs the TypeScript sources directly, so types must be
erasable: no enums and no parameter properties. Production uses esbuild bundles.

**Plain SQL.** Migrations are numbered SQL files with recorded checksums, applied under an advisory lock. Queries are
written in SQL through a small tagged template that turns every value into a bound parameter. Row security and functions are part
of the schema, and an ORM would hide them.

**Five database roles.** `migrator` owns the schema. `app`, `worker`, `review_portal` and `ops_reader` own nothing and
cannot bypass row security. `review_portal` will only see the reviewer projection and `ops_reader` only aggregates.
The server refuses to report ready when it is connected with a role that row security does not bind.

**Tenant context lives for one transaction.** `app.workspace_id` and `app.user_id` are set with `SET LOCAL` semantics inside
the transaction that uses them. Without a context every tenant table is empty. Tests reuse a single pooled connection across
two workspaces to prove nothing carries over.

**Order comes from the room row.** Every change in a room locks its row and takes the next `head_seq`. Messages keep
`created_seq` for position and `updated_seq` for freshness, so a client can discard a payload that is older than what it shows.
Sequences are 64-bit and travel as decimal strings.

**Databases carry a marker.** `db:bootstrap` records the environment on the database itself and only a superuser can change
it. The seed requires a development or test marker, a local address and a matching `APP_ENV`. Any one of them missing stops it.

**The seed lives in `apps/server`, not `packages/db`.** The specification places it in the database package. It creates people
and messages through the same services the application uses, and those belong to the server. Keeping it next to them avoids
a dependency cycle and a second copy of the write path.

**Images come from the first registry that hands them out.** ECR Public and GHCR are asked first, then a mirror and Docker Hub. All of them limit
anonymous pulls for everybody behind one address together, so any single one breaks fresh installs on shared networks now and then.

**Accessibility is tested in a browser.** The usual lint plugin does not support the current ESLint. axe runs against the
rendered interface instead, in both themes and at phone and desktop sizes.

**Two differences from the prototype.** Channels are listed alphabetically rather than in creation order, and nobody can
open a direct message with themselves, because the specification defines a direct message as two distinct people.

**The business plan is not in this repository.** The repository is public. The engineering sections are copied to
[engineering-spec.md](engineering-spec.md). Market research, budget and pricing notes stay with the owner.

## Public website (M1.5)

**Inserted by the owner.** The website was planned for M8. On 22 December 2026 the owner asked for it between M1 and M2 and
supplied the texts. M2–M15 keep their numbers. M8 still owns the release.

**Two documents, not one app.** Public pages are finished HTML files, written at build time from React components. The app is a
separate document (`app.html`) for `/open`, `/signin`, `/w/…` and the other account pages. A cached public page therefore
can't contain anything about a workspace, and the homepage loads no app code. The app used to start at `/` and now starts at
`/open`.

**Only what moves is hydrated.** Each interactive part is a named island with its own script. The rest needs no
JavaScript, and every page can be read without it. A framework with its own server would have replaced the existing Vite
setup for no gain here.

**One registry, one function for buttons.** `routes.ts` holds every address, title and description once. Menus, links, the sitemap
and the checks read it. `actions.ts` decides which button leads where for each kind of release. Neither reaches the browser, because
both know about pages that are not released.

**Settings decide at build time, tests decide what is finished.** `SITE_MODE`, prices and the address are settings. Whether a
feature works is not: `released.ts` changes in the commit that records the evidence. Nobody can publish a claim or a draft
with an environment variable.

**A local build shows drafts, a hosted one cannot.** The difference is the address the site is built for. The hosted build refuses
pages that were made for one machine.

**The page asks whether you are signed in only if you were.** A note in the browser says that somebody signed in here. Without it
a public page makes no request. With it, it asks `GET /api/v1/session`, which always answers and only says whether there is a
workspace to open. The name appears after opening it.

**Comparisons expire.** Each claim names its source and the day it was checked. A comparison leaves the build when a source
no longer supports it, or 90 days after the check.

**Counting is off and stays in the browser.** The event types exist and are tested. No endpoint receives them until the
owner decides that one should.

**Only the app asks for a window of its own.** The header `Cross-Origin-Opener-Policy` takes away the handle that another site keeps
on a window it opened. For that, the browser moves the page to a new process. Public pages have nothing to protect, and their
visitors come from other sites all the time, so they do without it. It showed in a test: under remote control, 5 of about 1,600 such
moves in WebKit never ended, against none of 20,000 without the header. In WebKit without remote control the header made no difference.

**The website doesn't scroll gently.** `scroll-behavior: smooth` moved the page for a while after every anchor and every step of the
demo. In Firefox and WebKit a click in that time could land on what had just moved there. Jumps are immediate now.

**Movement has rules.** The brief asked for restraint. After seeing the first version, the owner asked for colour and movement, so the home page
and the account pages have both. Movement follows the system setting, ends within five seconds or can be paused with one button, never takes
over scrolling, and nothing can only be understood by watching. The walkthrough at `/demo` keeps the brief's quiet rules.

**Every claim needs a test.** `content/features.ts` names a test next to each line under "What your team can use today". A unit test fails if that
test is missing or skipped, or if something listed as coming next is claimed. The page can't get ahead of the product.

**Faces come from the owner.** Eight photos supplied on 22 December 2026 replaced the drawn faces. They are cropped, scaled and tinted, nothing else,
and carry no metadata. The names are invented, the examples say that they are samples, and no face stands beside an opinion about
ThreadBuz. One photo showed another company's advertisement and was left out.

**Figtree, from our own address.** The typeface is free to use and ships with the site, so no other company learns who visits. A stand-in
with the same measurements shows until it has loaded, and no line moves when it does. The workspace keeps the system's typeface.

**A production website may be found.** Since the owner put it online, a working production deployment lets search engines in.
`MARKETING_INDEXABLE=false` closes it again. Anything that isn't production always asks them to stay out.

**Nothing that slides in holds the page.** Safari keeps the page steady by holding on to something visible. If that is still sliding in, Safari
corrects by a pixel and forgets to scroll to the control that just got the focus. Such sections are excluded with `overflow-anchor`.

## Accounts and messages (M2)

**Better Auth is a library here, not a set of public endpoints.** The app has its own small set of routes under `/api/v1/auth`. The only
address of the library that can be reached is Google's callback. New library features can't open a way in by accident.

**Links in mails carry their token after a `#`.** Browsers don't send that part to servers, so it is in no access log and
no referrer. Opening a link changes nothing. The page that opens asks for a click first.

**Google needs a confirmed address.** An account whose address Google has not confirmed is refused, because invitations and
ownership go by address.

**Two people in one browser.** Every request names the person its tab belongs to. If somebody else signed in meanwhile in another
tab, the server refuses it instead of sending a message under the wrong name.

**Hints travel, content does not.** The socket only says that a room has something new. The browser then asks for it, and the
database decides again whether this person may see it. A lost hint costs time and never a message.

**Changes of one person's presence wait for each other.** Two under way at once could reach the database in the wrong order, and
somebody who is here looked away until the next change. A server that stops waits for them too, or a person who has
left would look present for another minute and a half.

**The worker looks before it inserts.** PostgreSQL signals every insert statement, also one that adds nothing. The hourly job was
inserted on every pass, so an idle worker woke itself forever.

**Asking who is signed in can't end a session.** An open page learns that its session is over from requests it makes in the name of its
account. The question "who is signed in?" doesn't count, or its own answer would trigger it again.

**The tabs of a browser wait while its session is replaced.** A new password ends the old session before the next cookie arrives. For that moment
the tabs share a lock, so none of them asks with the old one and signs its owner out. Other requests may still be under way, so the server never
passes on the library's order to delete a cookie it doesn't know: that answer could arrive after the new cookie and take it away. For the same reason
only the answer to "who is signed in?" extends a session.

**Away is not wrong.** If PostgreSQL can't be reached, the server answers 503 and names the time to come back. The app says that the server is in trouble, keeps
what was written and goes on by itself. Only an answer about the request itself is shown as a mistake.

**Pictures have their place before they load.** Their measurements are stored with the message. A conversation doesn't move while somebody reads it.

## Pictures and client reviews (M3)

**Pictures are drawn anew.** What arrives is decoded and written again, so only its pixels are kept. The place, the camera, hidden text and
anything attached behind the picture disappear, and a file that only pretends to be a picture can't get through. A picture that
moves is refused, because a client can't approve one frame of it.

**Every look is a question.** There is no address that opens a picture for whoever holds it. The browser may keep a copy, but asks each time
whether this person may still see it. The answer "yes, unchanged" costs one small request and reads no picture.

**The database counts the storage.** Space is reserved before the first byte is kept and given back by the same row that held it. Uploads that
arrive together can't get past the limit, and no code has to remember to count.

**Nothing is deleted halfway.** When a message goes, the names of its stored pictures move to a list in the same transaction. A job works through
that list and tries again until each of them is gone. An upload that nobody sends is given up after a day.

**Two places to keep them.** A server with a disk keeps pictures in a private folder. The hosted build keeps them in PostgreSQL, since its functions have
no disk that lasts and this needs no further account. It is meant for modest amounts. The provider limits what may leave the
database, so the function remembers what was used last.

**Large photos shrink before they travel.** The hosted function takes 4.5 MB per request, and phones make larger photos. The browser makes them fit and
says so. The server stays the one that decides.

**Trouble with a picture is told where it is.** It stands in the message box beside the picture, not in a notice that fades. Notices let clicks through.
They used to cover the message box for as long as they stayed.

**A project is a client.** Everyone in the workspace sees the names of the clients. What a client was sent can be seen by those who can read the conversation
it came from. A client is created by the first request for it and goes with the last one. Archiving gives its place in the plan back,
stops new requests and leaves alone what the client already has.

**The client's side is a system of its own.** It has its own page, addresses, cookie, secret, sign-in tables and database login. That login can call a
handful of functions and read no table of a workspace. If the page had a mistake, there would be nothing behind it to find.

**A link opens nothing.** It names one version for one mailbox. Whoever opens it asks for a code, and the code goes to the mailbox the team wrote
down, never to an address somebody types. Until then every link gives the same answers, whether it exists or not. Opening a link changes nothing,
so a mail scanner can't approve anything.

**The link is a path, not a fragment.** Staff links carry their secret after a `#`. Some mail programs cut that off, and a client can't be asked to
repair an address. ThreadBuz logs route patterns only, the page sends no referrer, and the code from the mailbox is still needed.

**What was sent stays as it was sent.** A version is frozen when it goes out: title, caption, picture, mailbox and a checksum over them. The database
refuses to change it, whoever asks. A change means a new version, and the one before it can no longer be decided on.

**Reviews keep their pictures without copying them.** The picture of a message and that of a version stand for the same bytes. Those are never changed and go when
nothing refers to them any more. Deleting the message doesn't take away what a client approved.

**One decision wins.** Sending, withdrawing, expiring and deciding lock the request and its version in the same order. The decision, the line in the
thread, the record and the letter to the team are written together or not at all. The same answer sent twice is one decision, and a
different one is told that the request is closed.

**Time runs out by itself.** Every question about a link looks at the clock. A job writes it down later, and nothing depends on that job.

**An expired link is not extended.** "Send the link again" is for letters that got lost and keeps the date. After it, the team sends a new version, so
the client always decides on something that is current.

**Decisions appear in the thread.** They are lines of the system, so nobody can edit or delete them. They don't make the conversation unread
for everybody. Whoever follows the request up sees it counted under "All reviews" and gets a letter.

**The reviewer's page is small and shares almost nothing.** It loads 80 KiB of scripts and no code of the workspace. The build fails if it grows beyond 100 KiB or
if the counting of the public pages gets into it.

**No mail, no reviews.** Without a mail service nobody could prove a mailbox. The app then says what is missing, instead of
offering a request that can't arrive. Mail counts as set up only with a key and a sender address.

## Everyday messaging (M4)

- **Search uses the database.** A folded word index in PostgreSQL finds words and their beginnings. The readable conversations are filtered before anything is ranked or counted.
- **Notifications ask the server which messages deserve one.** The browser keeps where it stopped and one tab asks at a time, so nothing is shown twice. Web push stays off until M14.
- **Channels start with "Mentions only".** Direct messages always notify unless muted.
- **"Mark unread" belongs to one browser.** The shared reading position only moves forward.
- **A profile picture is cut in the browser and written anew by the server.** It is a 192 pixel WebP in the database, readable only inside its workspace.
- **Single keys work only while a message has the focus**, so they never get in the way of writing.

## Safety for real clients (M5)

- **Mail has a daily budget.** Signing in, recovery and clients' codes always find their reserved share. Everything else waits for the next day instead of failing.
- **Two-step sign-in belongs to passwords.** Whoever continues with Google has Google's second step, and ours doesn't ask again. `REQUIRE_PRIVILEGED_MFA=true` makes managing a workspace wait until a password account has it. It is off by default.
- **An export is never stored.** It is written while it is downloaded, and every page checks again who asks. It holds what this person can read, so an owner can't use it to read private channels.
- **Before exporting or deleting, the password is asked again.** Accounts without one need a sign-in from the last 15 minutes.
- **Deleting ends access at once and the data a week later.** Only the operator can undo it. The numbers of deleted workspaces are kept, so a restored copy forgets them again.
- **The history names actions, not contents.** It shows no channel names, client addresses or words. It is kept for a year.
- **Backups use standard tools.** `pg_dump`, ZIP and GnuPG can be opened without ThreadBuz.
- **An address gets 3,000 requests a minute.** An office behind one address stays far below it. Expensive actions have their own, lower limits.

## Usage and plans (M6, M7)

- **Numbers come from what is there anyway.** Nobody is watched. A team sees its own, and the operator only gets the sum of the workspaces whose owners turned sharing on.
- **A plan changes in one place**, `authz.set_plan`. Limits, state and what the workspace may still do change together. The chat's own database login can't call it.
- **The provider's signed message counts, nothing else.** Not a return from a payment page, and not what a message calls the plan: only a known price does. Each message counts once, and an older one that arrives late changes nothing.
- **Seven days after a failed payment, then read-only.** Reading, clients' answers and downloads go on. When a renewal date passes without any message, the seven days begin three days later.
- **Nothing is deleted by itself when a plan ends.** After 30 days the operator can delete the workspace, with a reason and another week to undo it.
- **A smaller plan removes nobody.** New people, clients and pictures wait until there is room.
- **Workspaces of `OWNER_EMAIL` never run out.**
- **The operator's page has a login that reads no table.** It needs a code from an authenticator app every half hour, also for accounts that sign in with Google, and a reason for every action. For everyone else it doesn't exist.
- **Trials that were already running got 60 days**, because nobody had been told when they would end.

## Moving in and out

- **A Slack export is read in the owner's browser.** The file itself never reaches the server, only the messages of the channels that were picked. Private channels and direct messages stay out.
- **Imported messages belong to whoever imported them** and name the original author. Nobody gets a login or a letter because of an import. Their words can't be edited.
- **Closing an account keeps its messages** under "Former member", because they are part of other people's conversations. The only owner of a workspace has to hand it over or delete it first.
- **The app can be installed but works without a service worker.** With one, the browser lost the last read position when a tab was closed, and there is nothing private it should keep.
- **15,000 requests a minute per address.** An office of a hundred shares one.

## Apps and workflows

- An app belongs to one workspace. An owner or admin connects it, sees what it may do, and chooses the channels. They can only choose what they read themselves. Direct messages stay closed to every app.
- Three rights: write, read new messages, answer a command. An app without the right to write has no token.
- The token is stored as a digest and travels in a header. The signing secret is stored encrypted, because signing needs it. Both are shown once. A new token replaces the old one at once; an old secret signs along for 24 hours.
- Every request to an app carries `x-threadbuz-delivery`, `x-threadbuz-timestamp` and `x-threadbuz-signature`. The signature is `v1=` and the HMAC-SHA256 of `timestamp.body`. A repeated delivery has the same number, so the app can ignore it.
- Six attempts for a message, three for a command, one for a test. A refusal (4xx) and a redirect are final. After 20 failures in a row the app is switched off.
- Requests go to public https addresses only. The name is resolved once, checked, and that address is used, so a name can't change to an address inside the network between check and use.
- What to send is read right before sending. A deleted message, a removed app or a closed channel sends nothing. The list of deliveries holds no text and is kept for 30 days.
- Apps and workflows never react to what an app, a workflow or an import wrote. That rules out endless answers.
- The database wants a person behind every message: whoever connected the app. People see the app's name with the tag “App”. Nobody can change its words; managers can delete them.
- Calendar and code integrations wait until a team asks for one. Nothing is passed on to another product by itself.

## Guests

- **A guest is a member with less**, never a fourth role. A server from before this change therefore treats them as an ordinary member at most, and the database still refuses the rest.
- **What guests may request is a list of what is open.** New requests are closed to them until somebody adds them.
- **Owners and admins decide where a guest takes part.** Members cannot bring them into further channels.
- **Guests take no seat.** Five for each seat of the plan are possible. That number is an assumption, like the other limits.
- **Reviews stay closed to guests.** Reviewers are other people with other rights.

## Notes and tasks

- **Notes are joined line by line, not letter by letter.** Different lines fit together by themselves. For the same line the writer sees both versions and chooses. That needs no server that holds open documents, so it works on every host.
- **Notes, tasks and links belong to a conversation** and have no rights of their own. Whoever may read there reads them, whoever may write there changes them.
- **A task sends only what was changed**, so two people never undo each other.
- **A task keeps its own words** when the message it came from is deleted. Deleting the message removes the message.

## Planning and calls

- **A message for later is kept as a time on the wall and a time zone.** Nine o'clock stays nine o'clock when clocks change. An hour that doesn't exist becomes the next one.
- **What can't be sent stays with its author**, with the reason. Nothing planned is lost silently, and nothing goes out for somebody who left.
- **Nobody can be added to a group conversation later.** Its members would hand over what was said before. A private channel is the place for that.
- **A shared message is a link.** Whoever may not read the original sees that, not its words.
- **Calls go from browser to browser.** Nothing in between could listen or record, and they cost nothing. The price: about four people, and participants can learn each other's network address, which the app says before joining. Each workspace turns calls on for itself.
- **A relay is optional and capped.** Its login ends after four hours. When a workspace has used up its month, calls go on without it.

## Devices, company sign-in and short answers

- **An installable web app before store apps.** It gets notifications, links and an icon without fees or a review by a store. Store apps wait for people who ask for them.
- **The service worker only shows notifications.** It keeps no page, so nothing private stays on a device after signing out.
- **A device belongs to a session.** The database deletes one with the other, so no path can forget it.
- **Company sign-in is a second door, not another key.** Were it a way into an account, whoever sets up a workspace could make a service that says "this is Maya" and read her other workspaces. So people sign in as themselves first, and the company adds its word for one workspace.
- **Owners and guests don't need it.** An owner has to get in on the day the service fails. A guest has no account there.
- **Joining by oneself counts only for the owner's own domain.** Google vouches for everybody with a Google account.
- **A short answer is made of sentences somebody wrote, each with its message.** A service may only point at what it was given. The server drops the rest, and checks once more who may read it.
- **Neither question nor answer is kept.** Then nothing can outlive a deleted message.

## Client pages

- **A page and not an account.** A client gets a link and a code for their mailbox, as for a review. There is nothing to sign up for and nothing of the workspace behind it.
- **The link alone opens nothing.** Links get forwarded and scanned. A link that signs somebody in by itself was left out on purpose.
- **Everything on it was put there for the client.** No conversation, note or task is connected to it, so nothing internal can appear by accident. The one thing that comes by itself is a review that went to the same mailbox.
- **What a client writes becomes a line in one channel.** Whoever reads that channel sees the page. A row needs a sender, so it carries the one who looks after the page, and nobody can change it in their name.
- **The link is kept encrypted, and not only as a digest.** Every later letter leads to the same page. A review keeps only the digest, because it is sent once. Replacing `OUTBOX_SECRET` means adding the addresses again.
- **Mail goes out when the team says so.** Not for every change, and at most once in ten minutes.
- **Closing always works.** Also when the channel was archived or sharing was switched off.
- **A document is a copy.** Taking it from a note fills a form, and what stands there when it is sent goes to the client. A later change to the note stays with the team.
- **Pictures only, and no other files.** Every picture is read and written anew, so nothing hidden arrives with it. Other kinds would need a virus scanner first.
- **What a client sends takes the team's space.** So the team can take it away again, which it can't with words and answers.
- **A colour has to carry white letters.** A lighter one is refused, because buttons would become unreadable.
- **The look is on the page and not in the address.** An own domain needs certificates and an address that somebody pays for. Letters still name ThreadBuz as the sender.

## Hosting

**Being ready has reasons.** The database can be away, refuse the login, be older than the code, or give the app too many rights. Only the first
passes by itself, so only then does the hosted server wait. For the others it tells the owner what to do.

**Nothing to do is not "now".** PostgreSQL's `greatest(0, NULL)` is 0. "The next job is due in" must therefore stay empty when there is none, or
the server never sleeps.

**Production only.** The owner wants releases to go to production and no previews. `main` is deployed, `claude/…` branches are not.

**The build prepares the database.** The owner connects an empty database and sets four values. Logins and secrets are derived from the
one password the provider gives out. This trades some independence between secrets for a setup without steps by hand. Every
secret can still be set separately. [Hosting](hosting.md) says what depends on that password.

**Idle tabs hang up where connections cost money.** Vercel counts memory for as long as any connection is open. One forgotten tab
would use up the free month in about a week. The server tells the browser whether to rest, so the same app stays connected
on a server of one's own.

**The client is built without pnpm's store.** The first deployment failed because Vercel expected a folder named `public`. The project
now writes Vercel's own output format. The second failed because the license check asked pnpm for its store, which Vercel does not
keep between builds. It now reads the installed packages, and CI builds once with an empty store to keep it that way.
