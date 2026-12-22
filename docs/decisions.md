# Decisions

Short records of choices that are not obvious from the code. The newest milestone is at the end.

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
