# ThreadBuz engineering specification

This is a word-for-word copy of the engineering sections of the master plan, so the project can be continued from this
repository alone. The full plan also holds market research, budget and pricing notes. It is kept outside the repository
because the repository is public. If the two ever disagree, the master plan wins.

Copied: appearance and interaction, sections 3 to 7, 10 and 11. Section numbers match the plan.

## Appearance and interaction specification

Use `brand/tokens.css`. The prototype is the visual reference when the styling below leaves room for interpretation. The goal is close Slack-like placement, density and keyboard behavior. This is independent software with no Slack affiliation. [Slack’s guide](https://slack.com/help/articles/360059928654-How-to-use-Slack--your-quick-start-guide) is a functional reference.

| Area | Light appearance | Dark appearance |
|---|---|---|
| App frame and navigation rail | #321542 | #24152E |
| Sidebar and text | #492959 and #E1D6E8 | #362541 and #E1D6E8 |
| Active conversation | #F5ECFF with #331441 text | Same high-contrast selection |
| Timeline and primary type | #FFFFFF and #212026 | #191A20 and #F0EEF3 |
| Secondary text and rules | #68666F and #E2E1E6 | #BBB9C2 and #3A3B42 |
| Accent, links and send button | #6741C7, #1066A3, #08765B | #BBABFF, #73C4FF, #08765B |
| Brand tile | #6C43DC with white T | Same violet tile |

- **Typography.** Use system UI, then Segoe UI and sans-serif. Use 16 px body at 1.48 line spacing, semibold 15–16 px sender names, 12–13 px metadata, 15 px sidebar labels and 19 px channel titles. Use Lucide icons with rounded strokes at 16–22 px. Use a 4 px spacing grid. No dashboard hero or marketing copy inside chat.
- **Desktop.** 48 px global bar with mark and wordmark, history, centered workspace search, keyboard hint and help. A 72 px vertical rail holds the workspace switcher, Home, DMs, Activity, Files, Later, More, create action and profile. Use a 242–318 px sidebar with workspace title, new message, Threads, Drafts, All reviews, collapsible channels, private locks, directs, badges and preferences. Selection persists on reload. Allow hiding the sidebar. Show separate unread and mention indicators.
- **Conversation.** Star, room icon, title and details, member avatars and menu in a 56 px row. Tabs for Messages, Files, Pins and Reviews. Group by local date. Use square portraits with 8 px corners, author and time on one baseline, plain messages on white and no chat balloons. Keep reactions close to the content. Reply count opens the matching thread in a right panel with a separate composer. Show full actions on hover, focus or touch menu.
- **Composer.** Rounded 11 px box fixed at the bottom of the conversation. Top formatting bar, auto-growing textarea, attachment, emoji, mention, optional media and send actions below. Enter sends, Shift+Enter inserts a line, Escape closes the topmost popover or pane. Ignore Enter during IME composition. Search on Cmd/Ctrl+K. Persist drafts per account, workspace and thread. Disable empty sends. Show sending, failure, retry and reconnect states.
- **Tablet and phone.** Collapse sidebar first. Under 820 px, show one main page, drawer for navigation and a separate thread view. Keep send above the software keyboard. Touch targets should have 44 px hit areas. Test 360, 390, 768, 1024 and 1440 px and 200% zoom. Respect safe areas, reduced motion, focus outlines and screen-reader labels. Never rely on color alone.
- **Appearance settings.** Light default, dark and system option, comfortable or compact messages, user avatar, custom status, time zone, optional notification sound and quiet hours. Preserve workspace color accents without weakening contrast. Cover hover, active, keyboard, empty, offline, loading, disabled, quota, error and reduced-motion states. Modal focus must return to the opener.
- **Public product.** Marketing headline “Your team’s conversations and approvals, together.” Actions “Start a workspace” and “View demo”. Show the actual interface and an approval example. Include transparent pricing, FAQ, sign in, privacy, terms, contact, export instructions and status. Do not publish fabricated logos, ratings, testimonials, uptime claims or inactive features.
- **Admin surfaces.** Workspace owners manage invites, member roles, retention, usage and billing. A separate owner-only platform console covers plan distribution, active workspaces, seats, message counts, error and queue health, email quotas, storage, payments, failed renewals, support actions and audits, without exposing conversation content.

## 3. Product boundaries and experience

### Three layers of delivery

| Layer | Deliver | Defer |
|---|---|---|
| Local proof | Two workspaces, verified test users, private channel, persistent chat, a single reviewable version, isolated reviewer and recorded decision | Payments, public signup, production hosting |
| Invite-only pilot | Public-to-staff and private channels, 1:1 DMs, threads, search, attachments, mentions, unread counts, decision queue, version history, admin usage, exports and recovery | Native clients, shared client chat, voice and video, AI |
| Paid web release | Plan enforcement, billing or recorded manual subscriptions, retention and deletion jobs, support controls, security review, working restores, PWA install and migration trial | Federation, full Slack API compatibility, enterprise SSO, advanced proofing and workflow builder |

### A day in the product

1. Burhan creates a workspace, invites a designer and opens a private channel named “North Bakery”. Only staff explicitly in that channel can see its contents. The designer posts a PNG ad and the proposed caption. Team members discuss the offer in a thread.
2. The account lead selects **Request review**. A client-safe preview starts with the selected caption and one approved image format. No other messages, filenames, reactions, author details, mentions, comments, external embeds or channel metadata carry across. The lead edits the public title and checks the recipient and preview before sending.
3. A reviewer follows the link, requests a code, verifies it, sees the ad and caption, then chooses **Request changes** with “Make it Friday” as the reason. The internal thread updates. A normal chat reaction can never approve a version.
4. The designer updates the text. The account lead submits v2. The old link cannot approve v1. After the reviewer approves v2, the queue shows who acted, when, the exact copy and a reference to immutable image bytes. A later edit to the source message leaves the approved version untouched.
5. A teammate searches for “Friday” or filters approved work by client. The account lead exports a client-safe receipt. This is an operational record of a mailbox-verified decision. Do not present it as proof of legal identity or an electronic signature.

### Screens and interaction contracts

| Route | What the user needs | Important states |
|---|---|---|
| `/start` and `/join/:invite` | Verify staff identity, create or accept workspace, choose display name, invite colleagues, start a channel | Invalid, expired, reused, revoked and wrong-account invites. The first owner creates one default staff channel. Bootstrap the initial owner with a one-time operator CLI invite. |
| `/w/:wid/c/:cid` | Workspace switcher, channels, DMs, fast switcher, chat timeline, composer, thread panel | Loading older messages preserves scroll. Jump to first unread. Retry pending sends safely. Keyboard focus returns on close. |
| `/w/:wid/inbox` | Mentions, replies, decisions and outstanding requests grouped by urgency | Read, unread, muted, cleared, revoked and empty. Suppress unauthorized previews. |
| `/w/:wid/search` | Search messages and permitted decisions, filter by channel, sender, date and type, jump to context | No leaking totals, snippets, suggestions or filenames from inaccessible spaces. |
| `/w/:wid/reviews` | Needs my action, waiting on client, overdue, approved, withdrawn. Show owner, client, version, last activity, due date | One current decision per deliverable. Old versions read-only for authorized staff. Show reminders sent. |
| `/review/:publicId` | One mobile-friendly deliverable, identity check, latest caption and image, feedback, explicit confirmation | Neutral before verification. Handle stale, already decided, missing, expired, offline and loading states without disclosing another client’s work. |
| `/w/:wid/settings` | Members, role changes, private channel controls, usage and quota, plan, session management, export and deletion | Last owner protection, invite revocation, downgrade preview, read-only state. |
| `/ops` | Founder-only view of accounts, workspaces, seats, billing state, queues, failures, storage, suspensions and audit entries | Separate authorization, MFA and action reason. Aggregate metadata only. No chat browser or silent impersonation. |

Use an original compact layout with visible labels for private work and external sharing. Desktop uses a navigation rail, list, timeline and optional thread panel. On a phone show one pane at a time and keep the reply or review action reachable without covering content. Support dark mode, keyboard use, visible focus, reduced motion, adjustable zoom and accessible announcements. Test 360 px, 768 px and 1440 px. Display local time and store UTC. Keep unsent drafts separate by user and workspace and clear on logout. Do not cache sensitive responses in a service worker.

### Specific chat behavior

- A public channel is discoverable only by active staff of the workspace. Joining is required to post. Private channels have explicit participants. DMs are workspace-bound between two distinct active staff and have exactly one conversation per unordered pair. A user in two workspaces has independent roles, inboxes and DMs.
- Plain text first, with bounded safe formatting, reactions, copy link, pin, mark unread, edit own message and delete to a tombstone. Support one level of replies. A deleted root preserves the thread. Never render raw HTML. No server-side URL fetching in v1.
- Record per-member read positions monotonically on actual view. A local “remind me” marker cannot rewind other devices. Do not count an author’s own posts. Muting suppresses alerts. Group notifications by conversation and deduplicate across restarts. Presence and typing are ephemeral, throttled and expire.
- A verified reviewer has access to one requested version only. A real two-way client channel is a separate future feature requiring an explicit permission model. Do not connect client sessions to staff chat or workspace search.

## 4. Architecture and paid API decisions

**Default build.** Use one TypeScript application deployed in a single region. Serve a Vite React client, Fastify HTTP API and Socket.IO on the same origin. A separate worker process runs the same server modules for email and maintenance. PostgreSQL is the only required data service. Keep all write paths in domain services with shared validation. Select a supported Node LTS and PostgreSQL major at setup. Lock compatible library versions, record them in the README and retain license notices.

| Capability | Local implementation | When money enters |
|---|---|---|
| Identity | Self-host [Better Auth](https://github.com/better-auth/better-auth) via its [Fastify integration](https://www.better-auth.com/docs/integrations/fastify) with PostgreSQL sessions. Mailpit captures development messages. | Outbound email and a verified domain for real reviewers. No hosted auth requirement. |
| Chat and presence | [Socket.IO](https://github.com/socketio/socket.io) attached to the HTTP server. Use HTTP for durable writes. | Hosting and network traffic. No paid messaging SDK, Pusher or Ably requirement. |
| Search and history | [PostgreSQL](https://www.postgresql.org/about/licence/) with [full-text indexes](https://www.postgresql.org/docs/current/textsearch-indexes.html), cursor pagination and room filters. | Database disk, RAM, CPU and recovery storage. Start with no external search engine. |
| Files | Private local directory outside the web root, via an object store interface. | Attached disk or S3-compatible storage such as R2. Both need backup capacity. |
| Notifications | Database inbox, browser notifications with permission and in-app changes. | Transactional email volume. Consider web push only after confirming browser delivery requirements. |
| Client approval | Existing auth library for email verification, versioned records, PDF or print view from server data. | No e-signature provider for informal decisions. Specialized signature services would be a separate product decision. |
| AI | Client and date filters, templated summaries and due-date queries. | No AI model or embeddings needed. Optional model inference later incurs API or compute cost and requires a privacy review. |
| Calls | Paste a meeting URL. Avoid fetching previews. | For native WebRTC, budget [TURN relaying](https://webrtc.org/getting-started/turn-server), e.g. [coturn](https://github.com/coturn/coturn), and [an SFU](https://docs.livekit.io/transport/self-hosting/) for groups. Compute, bandwidth and operations remain. |
| Billing | Admin-recorded pilot entitlement with audited expiry and no automatic charges. | A payment provider charges fees for collected payments. Use hosted checkout only after merchant onboarding. |
| Engineering tool | Claude Code runs on the developer side only. | [Claude Code access](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan) uses eligible plan allowances or API billing. An API key in the environment may select paid API usage. Never put it in the app. |

### Repository layout

```text
apps/web/                  React, TypeScript, accessible primitives, TanStack Query
apps/server/               Fastify, auth mounts, Socket.IO, domain services
apps/server/src/worker/    Mail delivery, quota cleanup, export, reminder jobs
packages/contracts/        Zod HTTP and event schemas, typed errors
packages/db/               SQL migrations, pg queries, tenant context, seed
packages/testkit/          Two-tenant fixtures and identity helpers
infra/                     Compose, Caddy, backup and restore scripts
tests/e2e/                 Playwright flows with independent browser contexts
tests/load/                Reconnect and chat fan-out workload
docs/                      Decisions, API, permissions, runbooks, progress
```

Keep one package manager, one lockfile, strict TypeScript, CI type checks, migrations from empty and previous schema, and test commands. Use Docker Engine with Compose or a compatible local runtime for PostgreSQL and Mailpit. Run the app without paid services. The database is on a private network. Caddy terminates TLS and proxies the HTTP API and sockets. TLS certificates can be obtained via [Let’s Encrypt](https://letsencrypt.org/). Avoid Kubernetes, Redis, separate microservices and extra databases initially.

### Configuration contract

```dotenv
APP_ORIGIN=http://localhost:3000
DATABASE_URL=postgresql://app:dev_only@localhost:5432/teamchat
MIGRATION_DATABASE_URL=postgresql://migrator:dev_only@localhost:5432/teamchat
BETTER_AUTH_SECRET=generate_locally
REVIEW_AUTH_SECRET=generate_separately
MAIL_DRIVER=mailpit
SMTP_HOST=localhost
SMTP_PORT=1025
FILE_DRIVER=local
FILE_ROOT=./var/private
MAX_UPLOAD_BYTES=10485760
BILLING_DRIVER=manual
ALLOW_PUBLIC_SIGNUP=false
ENABLE_WEB_PUSH=false
ENABLE_MEDIA_CALLS=false
```

Provide `.env.example` without real credentials and a local setup script that creates independent secrets with standard library utilities. Reject example values in production. Only initialize optional adapters when configured. Validate the DSN and selected API version. Start local app and worker with one command. Fail safely if the database schema is stale. Development fixtures, mail viewers, localhost URLs and admin shortcuts must be disabled on public hosts.

## 5. Permissions and PostgreSQL model

### Roles

| Operation | Owner | Admin | Member | External reviewer |
|---|---|---|---|---|
| Plan, owner transfer, delete workspace | Yes | No | No | No |
| Invite and remove regular staff | Yes | Yes | No | No |
| Discover staff-public channels | Yes | Yes | Yes | No |
| Read private channels or DMs | Only as participant | Only as participant | Only as participant | No |
| Post and reply | Joined active rooms | Joined active rooms | Joined active rooms | No |
| Open client request from a channel | Joined, sharing enabled | Joined, sharing enabled | Joined with send permission | No |
| Submit decision | Only via separate designated reviewer identity | Same | Same | One verified, pending version only |
| Export | Authorized scope only | Authorized scope only | Own permitted receipts | Own permitted receipt during session |

Founder operations is a distinct role. Administrative status does not grant content access. A workspace admin cannot elevate themselves, remove the last owner or silently join private rooms. Prohibit sharing directly from DMs. Start external sharing off for members. The preview must display the destination mailbox and require explicit confirmation.

### Data design

Use UUIDs, UTC timestamps, explicit foreign keys, unique constraints and transaction boundaries. Use parameterized SQL. Every tenant-owned row carries `workspace_id`. Add unique `(workspace_id,id)` keys so child rows can reference the tenant and target together. Use triple keys for room and version containment where needed. Natural keys below are additional uniqueness requirements.

| Tables | Required columns and invariants |
|---|---|
| Auth library tables | Separate staff user, session, account and verification tables from restricted reviewer identities and sessions. Use the library’s supported schema and migrations. |
| workspaces, memberships, invites | name, slug, plan, status, owner and timezone. Unique membership per workspace/user. Invites bind email, role, token digest, expiry, inviter and consumed/revoked time. |
| rooms, room_members | kind public/private/dm, archived_at, next_seq, title. Unique normalized DM pair per workspace. Unique participant per room, joined_at, last_read_seq, mute and notification preference. |
| messages, revisions | room, sender, body, client_message_id, root_id, created_seq, edited_at, deleted_at. Unique (workspace,room,sender,client_message_id). A reply references a root in that same room. Avoid keeping deleted bodies in revision logs. |
| reactions, pins, mentions | Unique actor, message and emoji for reactions. Pins and mentions reference the same tenant and channel as their message. |
| files, message_files | Private opaque key, detected format, bytes, digest, state, owner, scope, created_at. Immutable review assets have independent references. A user may not attach another room’s file by ID. |
| projects | Workspace, label, status, archived_at. Only active projects accept new reviews. Project counts use a locked workspace row when activating. |
| deliverables, review_versions | Deliverable binds workspace, channel, owner, project, source message, current version and due_at. Each version has a unique ordinal, frozen title, plain caption, immutable object reference, checksum, designated email, sent_at and state. |
| review_grants, decisions | Random public locator, restricted identity, version, expiry and revocation. One final decision per version, verified mailbox, outcome, submitted_at and bounded feedback. Submitted versions and decisions are append-only apart from explicit retention purges and state metadata. |
| room_events, outbox_jobs | Ordered per-room sequence, event type, object ID and timestamp. Outbox has unique deduplication key, attempts, lease, next_attempt, sent_at, failure class and minimal job data. |
| inbox, user_settings | Recipient, workspace, room, source event, type, read_at. Unique event per recipient/type. No copied message body. |
| entitlements, usage, billing_events | Tier, active seat count, storage bytes and reservations, state, period end, billing source, unique provider event ID, processed time. No payment card data. |
| audit_events, export_jobs | Actor, action, resource type and ID, time, reason code. Export requester, scope, state, expiry. Do not put message text, OTPs, review links or client assets in logs. |

Index `(workspace_id,room_id,created_seq DESC)`, `(workspace_id,room_id,root_id,created_seq)`, unread inbox by user, pending reviews by workspace/status/due, due jobs by run time, and membership by user. Use a generated `tsvector` with a GIN index over permitted non-deleted messages. Start with the simple text-search configuration and test names, punctuation, numbers and mixed English/Urdu text. Add exact matching for identifiers. Filter access before ranking, snippets, counts and pagination.

**Defense in depth.** Resolve identity from the server session. Verify membership before setting a transaction-local tenant context. Enforce [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) on tenant data with both read and write checks. A missing context must deny access. Run the API under a non-owner role without BYPASSRLS. Separate migration and operational roles. Keep auth bootstrap and job lookup narrowly scoped. Stage room authorization in the service layer and enforce room-specific policies or constrained views for sensitive tables. Do not create recursive membership policies. Exercise real policies with pooled connections and alternating tenants. Review routes must use a reduced data projection and no generalized tenant query access.

## 6. HTTP and real-time contracts

All staff routes use a verified session. Prefix workspace routes with `/api/v1/workspaces/:wid`, abbreviated `W` below. Validate every request and response. Use a request ID, machine-readable error code, field errors and a safe message. Return a generic 404 for inaccessible objects, 409 for stale or conflicting state, 413 for oversize data and 429 with retry guidance for throttling. Never return another workspace’s IDs in an error.

| Endpoint | Essential contract |
|---|---|
| `POST /api/v1/workspaces`, `POST W/invites`, `POST /api/v1/invites/accept` | Owner setup and default room in one transaction. Resolve the verified invite email and atomically claim one seat. |
| `GET W/rooms`, `POST W/rooms`, `POST W/dms`, `PUT/DELETE W/rooms/:id/members/:uid` | Filter by visibility. Unique DM creation under concurrency. Make removals transactional and revoke subscriptions. |
| `GET W/rooms/:id/messages?before=...` and `POST W/rooms/:id/messages` | Keyset pagination, default 50, max 100. Post plain text, root, attachment IDs and client-generated request ID. Deduplicate before publishing. |
| `PATCH/DELETE W/messages/:id`, `PUT/DELETE W/messages/:id/reactions/:emoji` | Check authorship, room state and revision. Apply changes atomically and append an event. |
| `PUT W/rooms/:id/read`, `GET W/rooms/:id/events?after=...` | Monotone read position bounded by committed room sequence. Page missed events or return resync_required. |
| `GET W/search`, `GET W/inbox`, `PATCH W/inbox/:id` | Permission-filtered results, scoped unread totals and stable cursor. |
| `POST W/rooms/:id/files`, `GET W/files/:id` | Stream through authenticated server. Enforce byte reservation, media validation and read permission every time. |
| `POST W/deliverables`, `POST W/deliverables/:id/versions`, `POST W/versions/:id/send` | Create draft, preview exact immutable payload, bind reviewer and enqueue one invitation. Require a unique idempotency key. |
| `GET W/reviews`, `POST W/versions/:id/withdraw`, `GET W/versions/:id/receipt` | Apply room permission again. Export only the approved scope. Withdraw pending versions and revoke grants. |
| `POST /api/review/:locator/code` and `POST /api/review/:locator/verify` | Neutral response. Send only to the bound mailbox. Isolated, short-lived restricted session on successful verification. |
| `GET /api/review/:locator`, `GET /api/review/:locator/asset`, `POST /api/review/:locator/decision` | Bind session, locator, current version, recipient and live grant. Return public projection only. Require explicit decision and expected version. |
| `GET W/usage`, `POST W/exports`, `POST W/deletion-request`, `POST /api/billing/webhook` | Authorize plan and export scope. Require reauthentication for destructive actions. Disable webhook when manual billing is selected. |

### Real-time correctness

1. Validate staff session and exact Origin at socket handshake. Authorize each subscription and event. Keep sockets for hints, presence and typing. Never trust a room name supplied by a browser. Use a per-room subscription list and evict invalidated sessions. Reviewers use authenticated HTTP only.
2. On a durable write, lock the room row, check current membership and idempotency, increment its sequence and write the message, event, inbox entries and outbox record in one transaction. Use the same ordering for all mutations and test conflicting requests. Retries return the committed result. Duplicate keys with changed payloads return conflict.
3. Acknowledge only after commit. Notify the single gateway via a PostgreSQL wake-up signal without message bodies. Read durable events on reconnect and periodically reconcile active room heads. Signals and [Socket.IO default delivery](https://socket.io/docs/v4/delivery-guarantees/) alone cannot guarantee recovery. Check active membership again before sending even a change hint. Do not let a late event republish deleted content.
4. Join the verified stream, buffer incoming hints, take a consistent history snapshot with its high-water sequence, then fetch subsequent events until caught up. Merge by stable IDs. Ignore already applied event sequences and fetch gaps in order. Handle lost acknowledgements and out-of-order edits. Expire event logs after a configurable 14 days and fall back to a fresh authorized snapshot.
5. Use ephemeral typing and presence with a timeout, not a database row per keystroke. Recheck sessions on expiry, logout, membership change and reconnect. Purge caches on loss of access. The database remains authoritative when the socket server restarts.
6. At higher demand, measure write latency, connection count, memory, database locks and egress. Split application and database when necessary. Add a shared Socket.IO adapter and session routing compatible with the chosen transport only when adding gateway replicas. Repeat revocation and recovery tests across nodes.

Example durable send and change hint. Encode large sequence numbers as decimal strings to preserve precision in JavaScript.

```json
{
  "request": {
    "clientMessageId": "72bcf844-53ca-4f3d-bf8b-7dac6ec75afa",
    "body": "The Friday creative is ready.",
    "rootId": null,
    "fileIds": []
  },
  "response": {"messageId": "405d69bc-37ab-426b-b5d6-7e078396c70e", "seq": "412"},
  "event": {"type": "room.changed", "roomId": "36738f88-1325-49b2-bac2-cc958b44b22e", "seq": "412"}
}
```

## 7. Review workflow, data protection and operations

### Immutable approval rules

| Current state | Permitted transition | Guard |
|---|---|---|
| Draft | Pending, discarded | Freeze title, caption and asset on send. Preview and confirm designated recipient. |
| Pending | Approved, changes_requested, withdrawn, superseded, expired | One atomic transition wins. Request changes requires a reason. Expiry is checked on every request even if the worker is asleep. |
| Changes requested, approved, withdrawn or expired | Create another draft version | Preserve the previous record. Sending a new version makes the latest decision pending. Do not carry approval across. |
| Superseded or decided | Read-only history for permitted staff | Old grants lose write access. Old versions cannot become current through a retry. |

A new draft does not displace a sent version until it is submitted. Lock the parent deliverable and version in the same order for send, withdraw, expiry and decision. Validate expected version and current state inside the transaction. Commit decision, audit, inbox and email job together. A repeat of the same accepted request returns its original receipt within the valid session. A conflicting second decision returns a safe conflict. Store a server timestamp, actor identity and exact approved snapshot. Do not rely on a mutable cloud file URL for an approval. Editing a reviewed image or caption requires a new version. Keep links in captions as inert text during review.

### Security baseline before external data

- Use maintained authentication and session libraries. For staff use verified email, password reset and session invalidation on sensitive changes. Require MFA for operations and privileged staff before a paid launch. Enforce HTTPS, secure HttpOnly cookies, same-site controls, CSRF protection, strict origin checks, a restrictive content policy and bounded message sizes. Log authorization denials without private payloads.
- Use an isolated [email verification flow](https://www.better-auth.com/docs/plugins/email-otp) for reviewers with a separate cookie name, secret, route and session audience. Block public access to generic reviewer signup and login endpoints. No user-supplied destination in the code request. A public locator alone never grants access. Use random opaque identifiers, hashed single-use codes, a proposed 10-minute code lifetime, five failed attempts, 60-second resend cooldown, 30-minute reviewer session and 7-day request expiry. Require an explicit POST to act. Link scanners and previews must be harmless. Redact locators from all logs, disable referral leakage, and never send secrets to analytics.
- Initial configurable limits include 4,000 characters per message, 10 MiB per file, 20 decoded megapixels, one review image, 10 messages per 5 seconds per user and 5 code sends per recipient per hour. Add IP, workspace and global limits. Test shared office IPs. Queue reminders separately from authentication mail. Reserve capacity for sign-ins and account recovery.
- Begin with plain text and JPEG, PNG or WebP images. Check magic bytes, decode within memory and CPU bounds, reject animated and unsupported formats, strip metadata, re-encode and store the resulting review image. Show that exact result in the preview. Store outside the web root, stream through authenticated handlers and set safe response headers. Reject SVG, HTML, archives, PDFs and video in this first version. Broader uploads require quarantine and scanning support.
- Use atomic storage reservations to prevent parallel quota bypass. Clean up failed uploads and orphaned objects. Deleting a message removes its body, search result and attachments unless another authorized record references its independent copy. Warn senders that shared review snapshots have their own lifecycle. Include version assets in the quota.
- Pilot retention proposal: keep active history while subscribed, with no arbitrary search window. Publish the quota and behavior at capacity. Pause new uploads when full and allow exports. On cancellation allow 30 days for export with restricted writes. Confirm deletion requests, revoke access immediately on deletion, then purge data and derived indexes on a documented schedule. Backups expire on their separate schedule. Keep a deletion ledger for restoration and reapply purges before bringing a restore online.
- Encrypt backups with standard tooling and keep restore credentials outside the app host. Verify storage encryption for production volumes and backups. Staff access is controlled by the server. This design does not provide end-to-end encryption. Publish an accurate data policy and subprocessor list before real clients enter the pilot. Avoid claims of formal compliance.
- Implementation references include [OWASP authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), [WebSocket security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html), [file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) and [token handling](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html). Review actual code and platform configuration before accepting customer data.

### Jobs and reliability

Run jobs with bounded retries, backoff and expiring leases. Use database locking to claim jobs safely. Check that the request and recipient are still valid immediately before sending. Suppress duplicates using a provider idempotency feature where available and reconcile uncertain results. A provider timeout cannot prove an email was never delivered. Expose a safe manual retry path. One reminder per pending version after a configurable delay is sufficient for the pilot.

Start with a single server for the app, worker and database. Pin a tested release image and deploy behind TLS. Keep PostgreSQL unreachable from the public internet. Limit SSH, rotate secrets and install updates. Expose minimal liveness and readiness endpoints. Track active sockets, p95 write and delivery time, errors, queue age, storage, memory, disk, database pool saturation, email rejections, backup age and restore results. Budget alerts at 70%, 85% and 95% require a named owner and response. Include one independent availability check.

**Proposed pilot recovery targets.** Nightly encrypted [PostgreSQL dumps](https://www.postgresql.org/docs/current/backup-dump.html) plus a matching manifest and independent copies of frozen files. Retain seven daily sets, verify checksums and run an isolated restore before inviting agencies, after migration changes and monthly. Include roles and required configuration separately. Aim for at most 24 hours of lost data and restoration within four hours. Disclose the risk. A VM backup alone is insufficient. For a paid release, add [base backups and continuous WAL archiving](https://www.postgresql.org/docs/current/continuous-archiving.html) and copy file objects promptly. Demonstrate a 15-minute recovery point and two-hour recovery time with a timed drill or publish the actual weaker objective. Reprice backup traffic and capacity first. A single host is a failure point.

Use additive migrations first, deploy a backward-compatible application, backfill separately, then remove obsolete columns in a later release. Rehearse rollback on a restored copy. On an access incident, disable sharing, revoke grants and sessions, preserve restricted audit evidence, investigate scope and follow the applicable incident notification process. Never use live billing or email in a restore drill.

## 10. Milestones M1–M15

The first eight milestones replace the old zero-based numbering. M1–M8 total 42–65 developer days, roughly 9–13 full-time weeks for one experienced developer with Claude Code assistance. This estimate excludes interviews, time waiting for customers, unexpected rework, outside reviews and M9–M15. Re-estimate after M2 from actual completed work. **Do not mark a milestone complete because a prototype has a similar screen.**

| Phase | Depends on | Scope | Required proof before completion |
|---|---|---|---|
| M1 · Brand and foundation · 2–3 days | None | Preserve ThreadBuz brand assets. Build a typed React shell, desktop, mobile, light and dark. Configure local Postgres, mail capture, scripts, migrations, CI and setup instructions. | Fresh checkout starts with zero cloud keys. Demonstrate empty and seeded states, two themes, keyboard navigation and phone widths. Retain the reference demo. |
| M2 · Accounts and live chat · 5–7 days | M1 | Verified signup, sign-in, reset, logout, onboarding, invites, switching, roles, public and private rooms. Durable message send, timestamps, pagination, live delivery, retries and reconnect. | Two independent browsers exchange posts and recover after socket loss. A third unrelated identity and a removed member cannot read, search or subscribe. Confirm PostgreSQL persistence after restart. |
| M3 · Client decisions · 5–8 days | M2 | Local image handling, private preview, isolated reviewer verification via Mailpit, immutable v1/v2, feedback, receipt, reminder suppression and queue. | Send the sample creative through a change request and approval. Demonstrate expired, forwarded and superseded links fail, simultaneous decisions resolve once, and private text never leaves the channel. |
| M4 · Everyday messaging · 6–9 days | M2, M3 | 1:1 DMs, threads, reactions, history, edits, tombstones, mentions, read positions, inbox, search, drafts, pins, files, mute, presence and mobile controls. | Exercise every command by pointer and keyboard. Verify room-specific search, monotone read state, draft separation, muted alerts, thread recovery and no duplicate DMs. |
| M5 · Pilot safety · 6–10 days | M4 | Secure external storage and mail adapters, queues, staff management, quota checks, MFA, export, deletion, audit, abuse controls, backups, staging and rollback. | Timed restore of DB and files, denied-access suite, mail outage drill and usage limits pass. No live client data before this gate. |
| M6 · Adoption · 4–7 days | M5 | Implement privacy-safe metrics, onboarding prompts, keyboard help, mobile polish and bottleneck fixes. Run the section 1 pilot with permission. | Show actual decisions, returning workspaces, reviewer completion, time to approval and buying evidence. Flag real-world evidence pending if it is missing. |
| M7 · Paid plans and operations · 5–8 days | M5, M6 for live sales | Trial, Studio and Agency tiers. Usage meter, billing state, webhook fixtures, grace policy, upgrade, cancellation and platform operator console. | Duplicate, invalid and reordered billing events cannot change entitlements incorrectly. Owner actions require MFA and an audit reason. No live charge during development. |
| M8 · Web launch · 9–13 days | M5–M7 | Landing and onboarding, installable PWA, authorized Slack export import, retention, disaster recovery, performance, security and accessibility checks, migration runbook and support. | Complete section 11 with measurements. Rehearse restore and rollback. Publish only under separate deployment authority. |
| M9 · Advanced messaging | M4 | Group DMs, custom sidebar folders, unread view, scheduled sends, draft sync, saved searches, reminders, shared links, channel archive and per-device notification schedule. | A scheduled send is delivered once across worker restarts and DST. Removed users cannot receive reminders or read old deep links. |
| M10 · Calls and clips | M5 | Audio rooms, video, screen sharing, device selector, join links, participant grid, mute, leave and audio clips. TURN fallback and group SFU under a cost flag. | Test network changes, denied camera permission, three participants, stop-sharing and removal. Record relay traffic. No recording by default. |
| M11 · Collaborative content | M4 | Canvas-style shared notes, lists, task owners, deadlines, message-to-task, channel bookmarks and version history. | Two editors converge or receive explicit conflict resolution. Deleted and private content stays out of unauthorized search. |
| M12 · External collaboration | M5, M9 | Guest invitations, single and multi-room permissions, shared client channels, cross-organization identity, revocation and expiry. Keep approval-only viewers isolated. | Two test companies can see only selected rooms. Disconnection ends file, socket, index and notification access. |
| M13 · Automation and integrations | M5 | Webhook apps, slash commands, app scopes, workflow steps, event delivery, retries, logs and explicit per-workspace installation. Add calendar and code integrations only when requested. | Validate signatures and scope boundaries, retries, revocation, delivery logs and secret rotation. No implicit forwarding to another product. |
| M14 · Native and enterprise | M8 | Desktop and mobile packaging, push, deep links, SSO, provisioning, policy controls, export administration and audit reporting. | Real-device delivery, lock-screen privacy and session revocation tests. Verify paid developer accounts and enterprise readiness separately. |
| M15 · Optional AI and scale | M8 plus measured need | Opt-in search assistance and summaries, usage caps, deletion propagation, read replicas, shared socket transport and regional recovery when warranted. | Core chat still works when AI is off. Every answer respects current permissions. Show unit costs and repeat cross-node replay and restore tests. |

The local product proof ends at M3. A controlled pilot can begin after M5, roughly 24–37 developer days. The later milestones are a feature roadmap for broader Slack-like capabilities. Full equivalence, every integration and exact visual matching across future Slack releases are outside the launch estimate.

### Carry work between sessions

For each stage create a checklist from the table, the detailed requirements above and the applicable tests in section 11. Use one branch or isolated working change per stage. Preserve working behavior, add migrations and rollback notes, run the relevant tests, record exact output summaries and review the UI at desktop and phone sizes. Update `docs/progress.md` with completed tasks, test evidence, changed paths, pending issues and the **next executable task**. Continue automatically when safe. Leave unsupported external integrations visibly unavailable. Never manufacture credentials, messages, analytics, customer decisions or test passes.

```text
Resume ThreadBuz from CLAUDE.md and docs/progress.md. Check the repository state against this plan. Continue from the first unmet acceptance test. Retain all confirmed brand choices, application behavior, costs and security boundaries. Advance through unblocked milestones and keep the project runnable. Tell me what works, how to test it and which items still need external access.
```


### Suggested project commands to implement

```bash
pnpm install --frozen-lockfile
pnpm setup:local
pnpm infra:up
pnpm db:migrate
pnpm db:seed
pnpm dev
# In another terminal
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm test:load
pnpm restore:verify
```

Generate and validate the lockfile during M1 before using frozen installs. Setup must be idempotent. The seed must refuse a non-development database. Limit restore and load tests to temporary isolated environments. These commands are a target contract to create.

## 11. Test matrix and release decision

| Test | Expected evidence |
|---|---|
| Tenant separation | Two tenants, overlapping names and a shared user. Check direct IDs, search, counts, sockets, files, exports and suspended users. No cross-tenant data. |
| Private room access | Owner outside a private room cannot see content, names or previews. Sockets stop receiving after removal. |
| Delivery | Two clients send simultaneously. Drop acknowledgements, reconnect and restart the gateway. Each committed message renders once in room order. Edits win over stale payloads. |
| Read cursors | Race two devices. Lower sequence never rolls back the other. Muted rooms do not emit alerts. |
| Review isolation | Put a unique private phrase in staff chat. Review HTML, JSON, file metadata, receipt and email never contain it. A forwarded link alone reveals no content. |
| Versions | Submit v2 with v1 open. Race conflicting decisions. Only one transition commits. Past snapshots are immutable. Reviewer token cannot call staff endpoints. |
| Files | Invalid media, oversized input, duplicate retry, interrupted upload and parallel quota claims. No orphan objects, overbooking or changed review bytes. |
| Email | Simulate timeout, daily quota, duplicate job and expired code. Link visits never approve. Suppress reminders after a decision. |
| Billing | Duplicate and stale events, expired trial, concurrent seat claims, downgrade below usage, export window and purge. No silent data loss. |
| Recovery | Restore into isolation. Check counts, sampled messages, approved image checksums, deletion ledger and disabled external delivery. Time the drill. |
| Usability | Keyboard focus, 200% zoom, phone rotation, poor network, offline reconnect, Chromium, Firefox and WebKit. |
| Capacity | Start at 50 connections. Test 100 sockets and five writes per second for 15 minutes, then reconnect half. Model 20 subscribed clients per busy room plus an independent file workload. Report p50/p95/p99, resources and errors. |

Proposed same-region targets on the tested configuration are p95 below 500 ms for durable send acknowledgement and below one second for another active browser to render the post, excluding file transfer. Require zero lost committed messages after reconnect, zero unauthorized disclosures and zero duplicate final approvals. Disaster recovery has a separate measured recovery point. Report actual measurements and failures. No benchmark has been run as part of this plan.

### Release checklist

- [ ] A new developer can run the software locally without vendor keys.
- [ ] Two independent browsers complete v1 → changes → v2 → approval and find the correct receipt later.
- [ ] Access control, recovery, capacity, mail failure, retention and billing tests pass for the intended release.
- [ ] The founder can see usage, billing, backup age and failure alerts without reading private chat.
- [ ] Pilot users know the actual limits, data lifecycle and support process. A named operator handles backups and incidents.
- [ ] The team has real conversion evidence and an acceptable support burden before expanding infrastructure.
