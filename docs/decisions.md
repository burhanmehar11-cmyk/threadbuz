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

**Images come from ECR Public and GHCR.** They are the publishers' own images. Docker Hub limits anonymous pulls, which
breaks fresh installs on shared networks.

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
the tabs share a lock, so none of them asks with the old one and signs its owner out.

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
