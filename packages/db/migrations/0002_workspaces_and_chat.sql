-- Workspaces, membership, rooms, messages and the durable event log.
-- Every tenant row carries workspace_id, and child rows reference (workspace_id, id) pairs so a
-- foreign key can never join two tenants.

------------------------------------------------------------------ request context

CREATE SCHEMA authz;
REVOKE ALL ON SCHEMA authz FROM PUBLIC;
GRANT USAGE ON SCHEMA authz TO app, worker;

CREATE FUNCTION authz.workspace_id() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE
  RETURN nullif(pg_catalog.current_setting('app.workspace_id', true), '')::uuid;
CREATE FUNCTION authz.user_id() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE
  RETURN nullif(pg_catalog.current_setting('app.user_id', true), '')::uuid;

------------------------------------------------------------------ tables

CREATE TABLE workspaces (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,46}[a-z0-9])?$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'read_only', 'suspended', 'deleting')),
  timezone text NOT NULL DEFAULT 'UTC',
  -- Incident switch: turns off every external request in the workspace.
  sharing_enabled boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES auth."user" (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth."user" (id),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'removed')),
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 80),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 80),
  status_emoji text CHECK (char_length(status_emoji) <= 16),
  status_text text CHECK (char_length(status_text) <= 100),
  status_until timestamptz,
  -- External sharing starts off for members. Owners and admins always have it.
  can_share boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX memberships_by_user ON memberships (user_id) WHERE status = 'active';

CREATE TABLE entitlements (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('trial', 'studio', 'agency')),
  state text NOT NULL CHECK (state IN ('trialing', 'active', 'past_due', 'read_only', 'canceled')),
  seat_limit integer NOT NULL CHECK (seat_limit > 0),
  project_limit integer NOT NULL CHECK (project_limit > 0),
  storage_limit bigint NOT NULL CHECK (storage_limit > 0),
  review_limit integer NOT NULL CHECK (review_limit >= 0),
  period_start timestamptz NOT NULL DEFAULT now(),
  period_end timestamptz,
  source text NOT NULL DEFAULT 'system' CHECK (source IN ('system', 'manual', 'provider')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usage (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  storage_bytes bigint NOT NULL DEFAULT 0 CHECK (storage_bytes >= 0),
  reserved_bytes bigint NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE invites (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('admin', 'member')),
  token_digest bytea NOT NULL UNIQUE,
  inviter_id uuid NOT NULL REFERENCES auth."user" (id),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_by uuid REFERENCES auth."user" (id),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX invites_open ON invites (workspace_id, email) WHERE consumed_at IS NULL AND revoked_at IS NULL;

-- One-time permission to create a workspace, issued by the operator CLI. Not tenant data.
CREATE TABLE operator_invites (
  id uuid PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  token_digest bytea NOT NULL UNIQUE,
  tier text NOT NULL DEFAULT 'trial' CHECK (tier IN ('trial', 'studio', 'agency')),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  workspace_id uuid REFERENCES workspaces (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rooms (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('public', 'private', 'dm')),
  name text CHECK (name = lower(name) AND char_length(name) BETWEEN 1 AND 80 AND name !~ '[[:space:][:cntrl:]#@:/\\.,;!?"''<>(){}*`~|&%$^+=]' AND name !~ '[][]'),
  topic text NOT NULL DEFAULT '' CHECK (char_length(topic) <= 250),
  -- Ordered pair of user ids, so one direct conversation exists per unordered pair.
  dm_key text,
  is_default boolean NOT NULL DEFAULT false,
  sharing_enabled boolean NOT NULL DEFAULT true,
  -- Highest committed sequence. The row lock taken to raise it orders every mutation in the room.
  head_seq bigint NOT NULL DEFAULT 0,
  archived_at timestamptz,
  created_by uuid NOT NULL REFERENCES auth."user" (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  CHECK ((kind = 'dm') = (dm_key IS NOT NULL)),
  CHECK ((kind = 'dm') = (name IS NULL))
);
-- Public names are unique. A clash with a private room is never reported, because the error itself
-- would reveal that the private room exists.
CREATE UNIQUE INDEX rooms_public_name ON rooms (workspace_id, name) WHERE kind = 'public';
CREATE UNIQUE INDEX rooms_dm_pair ON rooms (workspace_id, dm_key) WHERE kind = 'dm';
CREATE UNIQUE INDEX rooms_default ON rooms (workspace_id) WHERE is_default;

CREATE TABLE room_members (
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  user_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_read_seq bigint NOT NULL DEFAULT 0,
  muted boolean NOT NULL DEFAULT false,
  notify text NOT NULL DEFAULT 'all' CHECK (notify IN ('all', 'mentions', 'none')),
  starred boolean NOT NULL DEFAULT false,
  PRIMARY KEY (room_id, user_id),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX room_members_by_user ON room_members (workspace_id, user_id);

CREATE TABLE messages (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'user' CHECK (kind IN ('user', 'system')),
  -- Client-generated request id. A retry finds the committed row instead of posting twice.
  client_message_id uuid NOT NULL,
  request_digest bytea NOT NULL,
  root_id uuid,
  body text NOT NULL CHECK (char_length(body) <= 4000),
  created_seq bigint NOT NULL,
  -- Sequence of the last event that touched this row. Clients drop payloads older than what they hold.
  updated_seq bigint NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  reply_count integer NOT NULL DEFAULT 0 CHECK (reply_count >= 0),
  last_reply_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  deleted_at timestamptz,
  UNIQUE (workspace_id, room_id, id),
  UNIQUE (workspace_id, room_id, sender_id, client_message_id),
  UNIQUE (room_id, created_seq),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  -- A reply can only point at a message in its own room.
  FOREIGN KEY (workspace_id, room_id, root_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, sender_id) REFERENCES memberships (workspace_id, user_id),
  CHECK (root_id IS DISTINCT FROM id),
  CHECK (deleted_at IS NULL OR body = '')
);
CREATE INDEX messages_timeline ON messages (workspace_id, room_id, created_seq DESC) WHERE root_id IS NULL;
CREATE INDEX messages_thread ON messages (workspace_id, room_id, root_id, created_seq) WHERE root_id IS NOT NULL;

CREATE TABLE message_revisions (
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  message_id uuid NOT NULL,
  revision integer NOT NULL,
  body text NOT NULL,
  replaced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, revision),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE
);

-- Ordered change log. Holds identifiers only, so replaying it can never bring back deleted text.
CREATE TABLE room_events (
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  seq bigint NOT NULL,
  type text NOT NULL,
  object_id uuid,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, seq),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX room_events_expiry ON room_events (created_at);

-- Work that must follow a commit: mail, reminders, cleanup.
CREATE TABLE outbox_jobs (
  id uuid PRIMARY KEY,
  workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE,
  queue text NOT NULL CHECK (queue IN ('auth', 'review', 'notify', 'maintenance')),
  kind text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  -- Identifiers only.
  data jsonb NOT NULL DEFAULT '{}',
  -- Encrypted one-time values such as a sign-in link. Cleared when the job ends.
  sealed bytea,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 8,
  run_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  failure_class text,
  provider_ref text,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (state NOT IN ('done', 'failed', 'cancelled') OR sealed IS NULL)
);
CREATE INDEX outbox_due ON outbox_jobs (queue, run_at) WHERE state IN ('queued', 'running');

-- Wakes the worker right after commit. It also polls, so a lost signal only adds delay.
CREATE FUNCTION public.outbox_wake() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_notify('tb_job', '');
  RETURN NULL;
END $$;
CREATE TRIGGER outbox_wake AFTER INSERT ON outbox_jobs FOR EACH STATEMENT EXECUTE FUNCTION public.outbox_wake();

-- Who did what. Never message text, codes, links or client assets.
CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  workspace_id uuid,
  actor_kind text NOT NULL CHECK (actor_kind IN ('staff', 'reviewer', 'operator', 'system')),
  actor_id uuid,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  reason text,
  detail jsonb NOT NULL DEFAULT '{}',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_by_workspace ON audit_events (workspace_id, created_at DESC);

------------------------------------------------------------------ access functions
-- These run as the table owner so that policies on memberships and rooms never call themselves.
-- They answer only questions about the current request's user and workspace.

CREATE FUNCTION authz.my_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
  WHERE m.workspace_id = authz.workspace_id() AND m.user_id = authz.user_id()
    AND m.status = 'active' AND w.status IN ('active', 'read_only')
$$;

CREATE FUNCTION authz.my_workspaces() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.workspace_id FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
  WHERE m.user_id = authz.user_id() AND m.status = 'active' AND w.status IN ('active', 'read_only')
    AND (authz.workspace_id() IS NULL OR m.workspace_id = authz.workspace_id())
$$;

-- Public rooms of the workspace plus every room the user takes part in.
CREATE FUNCTION authz.readable_rooms() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id FROM rooms r
  WHERE r.workspace_id = authz.workspace_id() AND authz.my_role() IS NOT NULL
    AND (r.kind = 'public' OR EXISTS (
      SELECT 1 FROM room_members rm WHERE rm.room_id = r.id AND rm.user_id = authz.user_id()))
$$;

CREATE FUNCTION authz.joined_rooms() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT rm.room_id FROM room_members rm
  WHERE rm.workspace_id = authz.workspace_id() AND rm.user_id = authz.user_id() AND authz.my_role() IS NOT NULL
$$;

-- Joined, not archived, in a workspace that accepts writes.
CREATE FUNCTION authz.postable_rooms() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT rm.room_id FROM room_members rm
  JOIN rooms r ON r.id = rm.room_id
  JOIN workspaces w ON w.id = rm.workspace_id
  WHERE rm.workspace_id = authz.workspace_id() AND rm.user_id = authz.user_id()
    AND r.archived_at IS NULL AND w.status = 'active' AND authz.my_role() IS NOT NULL
$$;

------------------------------------------------------------------ row security

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE operator_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY read_own ON workspaces FOR SELECT TO app USING (id IN (SELECT authz.my_workspaces()));
CREATE POLICY manage ON workspaces FOR UPDATE TO app
  USING (id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'))
  WITH CHECK (id = (SELECT authz.workspace_id()));

CREATE POLICY read_colleagues ON memberships FOR SELECT TO app USING (workspace_id IN (SELECT authz.my_workspaces()));
CREATE POLICY edit_profile ON memberships FOR UPDATE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL)
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()));

CREATE POLICY read_plan ON entitlements FOR SELECT TO app USING (workspace_id IN (SELECT authz.my_workspaces()));
CREATE POLICY read_usage ON usage FOR SELECT TO app USING (workspace_id IN (SELECT authz.my_workspaces()));

CREATE POLICY manage_invites ON invites FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));

CREATE POLICY read_rooms ON rooms FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND id IN (SELECT authz.readable_rooms()));
CREATE POLICY change_rooms ON rooms FOR UPDATE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND id IN (SELECT authz.joined_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()));

CREATE POLICY read_participants ON room_members FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY add_participants ON room_members FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY own_room_state ON room_members FOR UPDATE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL)
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()));
CREATE POLICY remove_participants ON room_members FOR DELETE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.joined_rooms()));

CREATE POLICY read_messages ON messages FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY post_messages ON messages FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND sender_id = (SELECT authz.user_id())
    AND room_id IN (SELECT authz.postable_rooms()));
CREATE POLICY change_messages ON messages FOR UPDATE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()));

CREATE POLICY read_revisions ON message_revisions FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY write_revisions ON message_revisions FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()));
CREATE POLICY purge_revisions ON message_revisions FOR DELETE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()));

CREATE POLICY read_events ON room_events FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY append_events ON room_events FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.joined_rooms()));

-- The API can enqueue but never read the queue back.
CREATE POLICY enqueue ON outbox_jobs FOR INSERT TO app
  WITH CHECK (workspace_id IS NULL OR workspace_id = (SELECT authz.workspace_id()));
CREATE POLICY run_jobs ON outbox_jobs FOR ALL TO worker USING (true) WITH CHECK (true);

CREATE POLICY record ON audit_events FOR INSERT TO app
  WITH CHECK (workspace_id IS NULL OR workspace_id = (SELECT authz.workspace_id()));
CREATE POLICY read_audit ON audit_events FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
CREATE POLICY record_job ON audit_events FOR INSERT TO worker WITH CHECK (true);

-- Worker: one workspace per transaction, set explicitly for the job being handled.
CREATE POLICY job_workspace ON workspaces FOR SELECT TO worker USING (id = (SELECT authz.workspace_id()));
CREATE POLICY job_members ON memberships FOR SELECT TO worker USING (workspace_id = (SELECT authz.workspace_id()));
CREATE POLICY job_invites ON invites FOR SELECT TO worker USING (workspace_id = (SELECT authz.workspace_id()));
CREATE POLICY job_rooms ON rooms FOR SELECT TO worker USING (workspace_id = (SELECT authz.workspace_id()));

------------------------------------------------------------------ grants

GRANT SELECT ON workspaces, memberships, entitlements, usage TO app;
GRANT UPDATE (name, timezone, sharing_enabled) ON workspaces TO app;
GRANT UPDATE (display_name, title, status_emoji, status_text, status_until) ON memberships TO app;
GRANT SELECT, INSERT, UPDATE ON invites TO app;
GRANT SELECT ON rooms TO app;
GRANT UPDATE (name, topic, sharing_enabled, head_seq, archived_at) ON rooms TO app;
GRANT SELECT, INSERT, DELETE ON room_members TO app;
GRANT UPDATE (last_read_seq, muted, notify, starred) ON room_members TO app;
GRANT SELECT, INSERT ON messages TO app;
GRANT UPDATE (body, updated_seq, revision, reply_count, last_reply_at, edited_at, deleted_at) ON messages TO app;
GRANT SELECT, INSERT, DELETE ON message_revisions TO app;
GRANT SELECT, INSERT ON room_events TO app;
GRANT INSERT ON outbox_jobs TO app;
GRANT SELECT, INSERT ON audit_events TO app;
GRANT SELECT ON public.schema_migrations TO app, worker, review_portal, ops_reader;

GRANT SELECT ON workspaces, memberships, invites, rooms TO worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON outbox_jobs TO worker;
GRANT INSERT ON audit_events TO worker;

------------------------------------------------------------------ invariants

-- One level of replies, and only the author may change or remove the words.
CREATE FUNCTION authz.guard_message() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.root_id IS NOT NULL AND EXISTS (SELECT 1 FROM messages WHERE id = NEW.root_id AND root_id IS NOT NULL) THEN
      RAISE EXCEPTION 'nested_reply' USING ERRCODE = 'TB400';
    END IF;
    RETURN NEW;
  END IF;
  IF current_user = 'app' AND OLD.sender_id IS DISTINCT FROM authz.user_id()
     AND (NEW.body, NEW.edited_at, NEW.deleted_at) IS DISTINCT FROM (OLD.body, OLD.edited_at, OLD.deleted_at) THEN
    RAISE EXCEPTION 'not_author' USING ERRCODE = 'TB403';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS NULL OR NEW.body <> '') THEN
    RAISE EXCEPTION 'message_deleted' USING ERRCODE = 'TB409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_message BEFORE INSERT OR UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION authz.guard_message();

-- Read positions only move forward, whichever device writes last.
CREATE FUNCTION authz.guard_read_position() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.last_read_seq := greatest(NEW.last_read_seq, OLD.last_read_seq);
  RETURN NEW;
END $$;
CREATE TRIGGER guard_read_position BEFORE UPDATE OF last_read_seq ON room_members
  FOR EACH ROW EXECUTE FUNCTION authz.guard_read_position();

-- A workspace always keeps one active owner.
CREATE FUNCTION authz.guard_last_owner() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.role = 'owner' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active')
     AND EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id AND status <> 'deleting')
     AND NOT EXISTS (
       SELECT 1 FROM memberships WHERE workspace_id = OLD.workspace_id AND user_id <> OLD.user_id
         AND role = 'owner' AND status = 'active') THEN
    RAISE EXCEPTION 'last_owner' USING ERRCODE = 'TB409';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER guard_last_owner AFTER UPDATE OR DELETE ON memberships
  DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION authz.guard_last_owner();

------------------------------------------------------------------ events

-- Raises the room sequence, records the change and wakes the gateway after commit.
CREATE FUNCTION authz.append_event(p_workspace uuid, p_room uuid, p_type text, p_object uuid, p_actor uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE v_seq bigint;
BEGIN
  UPDATE rooms SET head_seq = head_seq + 1 WHERE workspace_id = p_workspace AND id = p_room RETURNING head_seq INTO v_seq;
  IF v_seq IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  INSERT INTO room_events (workspace_id, room_id, seq, type, object_id, actor_id)
    VALUES (p_workspace, p_room, v_seq, p_type, p_object, p_actor);
  PERFORM pg_notify('tb_room', json_build_object('w', p_workspace, 'r', p_room, 's', v_seq::text)::text);
  RETURN v_seq;
END $$;

-- Tells one person's open tabs that their room list, role or inbox changed.
CREATE FUNCTION authz.notify_user(p_workspace uuid, p_user uuid, p_what text) RETURNS void
LANGUAGE sql SET search_path = public, pg_temp AS $$
  SELECT pg_notify('tb_user', json_build_object('w', p_workspace, 'u', p_user, 'k', p_what)::text)
$$;

------------------------------------------------------------------ narrow entry points
-- Operations a person needs before they hold tenant access, or that touch rooms they cannot read.
-- Each one checks its own preconditions and returns identifiers only.

-- What a person holding an invitation link may learn from it. While public registration is closed, sign-up
-- also depends on this: possession of the token is required, so nobody can probe which addresses are invited.
CREATE FUNCTION authz.peek_invite(p_digest bytea)
RETURNS TABLE (kind text, email text, workspace_id uuid, workspace_name text, role text, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 'member', i.email, w.id, w.name, i.role,
    CASE WHEN i.consumed_at IS NOT NULL THEN 'used' WHEN i.revoked_at IS NOT NULL THEN 'revoked'
         WHEN i.expires_at <= now() THEN 'expired' WHEN w.status <> 'active' THEN 'unavailable' ELSE 'open' END
  FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.token_digest = p_digest
  UNION ALL
  SELECT 'owner', o.email, o.workspace_id, NULL, 'owner',
    CASE WHEN o.consumed_at IS NOT NULL THEN 'used' WHEN o.expires_at <= now() THEN 'expired' ELSE 'open' END
  FROM operator_invites o WHERE o.token_digest = p_digest
$$;

CREATE FUNCTION authz.create_workspace(
  p_workspace uuid, p_name text, p_slug text, p_timezone text, p_display_name text,
  p_room uuid, p_room_name text, p_invite_digest bytea, p_public_signup boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user auth."user"%ROWTYPE;
  v_invite operator_invites%ROWTYPE;
  v_tier text := 'trial';
BEGIN
  SELECT * INTO v_user FROM auth."user" WHERE id = authz.user_id();
  IF v_user.id IS NULL OR NOT v_user."emailVerified" THEN RAISE EXCEPTION 'unverified' USING ERRCODE = 'TB403'; END IF;
  IF p_invite_digest IS NOT NULL THEN
    SELECT * INTO v_invite FROM operator_invites WHERE token_digest = p_invite_digest FOR UPDATE;
    IF v_invite.id IS NULL THEN RAISE EXCEPTION 'invite_invalid' USING ERRCODE = 'TB404'; END IF;
    IF v_invite.email <> lower(v_user.email) THEN RAISE EXCEPTION 'invite_wrong_account' USING ERRCODE = 'TB403'; END IF;
    IF v_invite.consumed_at IS NOT NULL THEN RAISE EXCEPTION 'invite_used' USING ERRCODE = 'TB409'; END IF;
    IF v_invite.expires_at <= now() THEN RAISE EXCEPTION 'invite_expired' USING ERRCODE = 'TB409'; END IF;
    v_tier := v_invite.tier;
  ELSIF NOT p_public_signup THEN
    RAISE EXCEPTION 'invite_required' USING ERRCODE = 'TB403';
  END IF;

  INSERT INTO workspaces (id, name, slug, timezone, created_by)
    VALUES (p_workspace, btrim(p_name), p_slug, p_timezone, v_user.id);
  INSERT INTO memberships (workspace_id, user_id, role, display_name, can_share)
    VALUES (p_workspace, v_user.id, 'owner', btrim(p_display_name), true);
  PERFORM authz.apply_tier(p_workspace, v_tier, 'system');
  INSERT INTO usage (workspace_id) VALUES (p_workspace);
  INSERT INTO rooms (id, workspace_id, kind, name, is_default, created_by)
    VALUES (p_room, p_workspace, 'public', p_room_name, true, v_user.id);
  INSERT INTO room_members (workspace_id, room_id, user_id) VALUES (p_workspace, p_room, v_user.id);
  UPDATE operator_invites SET consumed_at = now(), workspace_id = p_workspace WHERE id = v_invite.id;
END $$;

-- Plan limits live in one place. Prices are hypotheses; limits are enforced in transactions.
CREATE FUNCTION authz.apply_tier(p_workspace uuid, p_tier text, p_source text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO entitlements (workspace_id, tier, state, seat_limit, project_limit, storage_limit, review_limit, period_end, source)
  SELECT p_workspace, t.tier, CASE t.tier WHEN 'trial' THEN 'trialing' ELSE 'active' END,
         t.seats, t.projects, t.bytes, t.reviews, CASE t.tier WHEN 'trial' THEN now() + interval '14 days' END, p_source
  FROM (VALUES ('trial', 3, 1, 250000000::bigint, 10),
               ('studio', 5, 5, 10000000000::bigint, 100),
               ('agency', 15, 20, 50000000000::bigint, 400)) AS t (tier, seats, projects, bytes, reviews)
  WHERE t.tier = p_tier
  ON CONFLICT (workspace_id) DO UPDATE SET tier = excluded.tier, state = excluded.state, seat_limit = excluded.seat_limit,
    project_limit = excluded.project_limit, storage_limit = excluded.storage_limit, review_limit = excluded.review_limit,
    period_start = now(), period_end = excluded.period_end, source = excluded.source, updated_at = now()
$$;

-- Claims exactly one seat. The entitlement row lock serialises concurrent acceptances.
CREATE FUNCTION authz.accept_invite(p_digest bytea, p_display_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user auth."user"%ROWTYPE;
  v_invite invites%ROWTYPE;
  v_limit integer;
  v_room record;
BEGIN
  SELECT * INTO v_user FROM auth."user" WHERE id = authz.user_id();
  IF v_user.id IS NULL OR NOT v_user."emailVerified" THEN RAISE EXCEPTION 'unverified' USING ERRCODE = 'TB403'; END IF;
  SELECT * INTO v_invite FROM invites WHERE token_digest = p_digest FOR UPDATE;
  IF v_invite.id IS NULL THEN RAISE EXCEPTION 'invite_invalid' USING ERRCODE = 'TB404'; END IF;
  IF v_invite.email <> lower(v_user.email) THEN RAISE EXCEPTION 'invite_wrong_account' USING ERRCODE = 'TB403'; END IF;
  IF v_invite.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'invite_revoked' USING ERRCODE = 'TB409'; END IF;
  IF v_invite.consumed_at IS NOT NULL THEN
    -- The same person repeating a request that already succeeded.
    IF v_invite.consumed_by = v_user.id THEN RETURN v_invite.workspace_id; END IF;
    RAISE EXCEPTION 'invite_used' USING ERRCODE = 'TB409';
  END IF;
  IF v_invite.expires_at <= now() THEN RAISE EXCEPTION 'invite_expired' USING ERRCODE = 'TB409'; END IF;

  SELECT e.seat_limit INTO v_limit FROM entitlements e JOIN workspaces w ON w.id = e.workspace_id
    WHERE e.workspace_id = v_invite.workspace_id AND w.status = 'active' FOR UPDATE OF e;
  IF v_limit IS NULL THEN RAISE EXCEPTION 'workspace_unavailable' USING ERRCODE = 'TB409'; END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE workspace_id = v_invite.workspace_id AND user_id = v_user.id AND status = 'active')
     AND (SELECT count(*) FROM memberships WHERE workspace_id = v_invite.workspace_id AND status = 'active') >= v_limit THEN
    RAISE EXCEPTION 'seat_limit' USING ERRCODE = 'TB409';
  END IF;

  INSERT INTO memberships (workspace_id, user_id, role, display_name)
    VALUES (v_invite.workspace_id, v_user.id, v_invite.role, btrim(p_display_name))
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET
      role = CASE WHEN memberships.status = 'active' THEN memberships.role ELSE excluded.role END,
      status = 'active', display_name = excluded.display_name, removed_at = NULL,
      joined_at = CASE WHEN memberships.status = 'active' THEN memberships.joined_at ELSE now() END;
  UPDATE invites SET consumed_at = now(), consumed_by = v_user.id WHERE id = v_invite.id;

  FOR v_room IN SELECT id, head_seq FROM rooms WHERE workspace_id = v_invite.workspace_id AND is_default FOR UPDATE LOOP
    INSERT INTO room_members (workspace_id, room_id, user_id, last_read_seq)
      VALUES (v_invite.workspace_id, v_room.id, v_user.id, v_room.head_seq) ON CONFLICT DO NOTHING;
    IF FOUND THEN PERFORM authz.append_event(v_invite.workspace_id, v_room.id, 'member.joined', v_user.id, v_user.id); END IF;
  END LOOP;
  PERFORM authz.notify_workspace(v_invite.workspace_id, 'members');
  RETURN v_invite.workspace_id;
END $$;

-- Every active member's tabs refresh the member list.
CREATE FUNCTION authz.notify_workspace(p_workspace uuid, p_what text) RETURNS void
LANGUAGE sql SET search_path = public, pg_temp AS $$
  SELECT pg_notify('tb_workspace', json_build_object('w', p_workspace, 'k', p_what)::text)
$$;

-- Creates a channel together with its first participants. A private room is unreadable until its first
-- participant row exists, so the two inserts cannot be separate requests.
CREATE FUNCTION authz.create_room(p_room uuid, p_kind text, p_name text, p_topic text, p_members uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_user uuid := authz.user_id();
BEGIN
  IF authz.my_role() IS NULL OR NOT EXISTS (SELECT 1 FROM workspaces WHERE id = v_workspace AND status = 'active') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
  IF p_kind NOT IN ('public', 'private') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'TB400'; END IF;
  INSERT INTO rooms (id, workspace_id, kind, name, topic, created_by) VALUES (p_room, v_workspace, p_kind, p_name, p_topic, v_user);
  INSERT INTO room_members (workspace_id, room_id, user_id)
    SELECT v_workspace, p_room, m.user_id FROM memberships m
    WHERE m.workspace_id = v_workspace AND m.status = 'active' AND (m.user_id = v_user OR m.user_id = ANY (p_members));
  PERFORM authz.append_event(v_workspace, p_room, 'room.created', p_room, v_user);
  PERFORM authz.notify_user(v_workspace, rm.user_id, 'rooms') FROM room_members rm WHERE rm.room_id = p_room;
END $$;

-- Opens the single direct conversation for an unordered pair. Concurrent calls return the same room.
CREATE FUNCTION authz.open_dm(p_room uuid, p_other uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_workspace uuid := authz.workspace_id();
  v_user uuid := authz.user_id();
  v_key text := least(v_user::text, p_other::text) || ':' || greatest(v_user::text, p_other::text);
  v_id uuid;
BEGIN
  IF authz.my_role() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF v_user = p_other THEN RAISE EXCEPTION 'dm_self' USING ERRCODE = 'TB400'; END IF;
  SELECT id INTO v_id FROM rooms WHERE workspace_id = v_workspace AND kind = 'dm' AND dm_key = v_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE workspace_id = v_workspace AND user_id = p_other AND status = 'active')
     OR NOT EXISTS (SELECT 1 FROM workspaces WHERE id = v_workspace AND status = 'active') THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404';
  END IF;
  INSERT INTO rooms (id, workspace_id, kind, dm_key, sharing_enabled, created_by)
    VALUES (p_room, v_workspace, 'dm', v_key, false, v_user)
    ON CONFLICT (workspace_id, dm_key) WHERE kind = 'dm' DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM rooms WHERE workspace_id = v_workspace AND kind = 'dm' AND dm_key = v_key;
    RETURN v_id;
  END IF;
  INSERT INTO room_members (workspace_id, room_id, user_id) VALUES (v_workspace, v_id, v_user), (v_workspace, v_id, p_other);
  PERFORM authz.append_event(v_workspace, v_id, 'room.created', v_id, v_user);
  PERFORM authz.notify_user(v_workspace, v_user, 'rooms'), authz.notify_user(v_workspace, p_other, 'rooms');
  RETURN v_id;
END $$;

-- Role and status changes. Rooms the administrator cannot read are still cleaned up, without revealing them.
CREATE FUNCTION authz.change_member(p_target uuid, p_role text, p_status text, p_can_share boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_workspace uuid := authz.workspace_id();
  v_actor uuid := authz.user_id();
  v_actor_role text;
  v_current memberships%ROWTYPE;
  v_room uuid;
BEGIN
  -- Lock the plan row first: seat counting and owner checks see one order of events.
  PERFORM 1 FROM entitlements WHERE workspace_id = v_workspace FOR UPDATE;
  v_actor_role := authz.my_role();
  SELECT * INTO v_current FROM memberships WHERE workspace_id = v_workspace AND user_id = p_target FOR UPDATE;
  IF v_actor_role IS NULL OR v_current.user_id IS NULL OR v_current.status = 'removed' THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404';
  END IF;
  IF p_target = v_actor THEN
    -- Anyone may leave, and an owner may step down. Nobody may raise their own role or permissions.
    IF p_can_share IS NOT NULL OR NOT (
         (p_status = 'removed' AND p_role IS NULL)
         OR (v_actor_role = 'owner' AND p_role IN ('admin', 'member') AND p_status IS NULL)) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
    END IF;
  ELSIF v_actor_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  ELSIF v_actor_role = 'admin' AND (v_current.role <> 'member' OR coalesce(p_role, 'member') <> 'member') THEN
    -- Admins manage regular staff only. Owner and admin seats are the owner's decision.
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
  IF p_status = 'active' AND v_current.status <> 'active' AND
     (SELECT count(*) FROM memberships WHERE workspace_id = v_workspace AND status = 'active') >=
     (SELECT seat_limit FROM entitlements WHERE workspace_id = v_workspace) THEN
    RAISE EXCEPTION 'seat_limit' USING ERRCODE = 'TB409';
  END IF;

  UPDATE memberships SET role = coalesce(p_role, role), status = coalesce(p_status, status),
    can_share = CASE WHEN coalesce(p_role, role) IN ('owner', 'admin') THEN true ELSE coalesce(p_can_share, can_share) END,
    removed_at = CASE WHEN p_status = 'removed' THEN now() ELSE removed_at END
    WHERE workspace_id = v_workspace AND user_id = p_target;

  IF p_status = 'removed' THEN
    FOR v_room IN
      SELECT r.id FROM rooms r JOIN room_members rm ON rm.room_id = r.id
      WHERE r.workspace_id = v_workspace AND rm.user_id = p_target AND r.kind <> 'dm' ORDER BY r.id FOR UPDATE OF r
    LOOP
      DELETE FROM room_members WHERE room_id = v_room AND user_id = p_target;
      PERFORM authz.append_event(v_workspace, v_room, 'member.left', p_target, v_actor);
    END LOOP;
  END IF;
  PERFORM authz.notify_user(v_workspace, p_target, 'access');
  PERFORM authz.notify_workspace(v_workspace, 'members');
END $$;

------------------------------------------------------------------ gateway questions
-- The socket gateway serves many people at once, so these take the identity as an argument.

CREATE FUNCTION authz.room_audience(p_workspace uuid, p_room uuid) RETURNS TABLE (user_id uuid, joined boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.user_id, rm.user_id IS NOT NULL
  FROM rooms r
  JOIN workspaces w ON w.id = r.workspace_id AND w.status IN ('active', 'read_only')
  JOIN memberships m ON m.workspace_id = r.workspace_id AND m.status = 'active'
  LEFT JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = m.user_id
  WHERE r.workspace_id = p_workspace AND r.id = p_room AND (r.kind = 'public' OR rm.user_id IS NOT NULL)
$$;

CREATE FUNCTION authz.active_members(p_workspace uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.user_id FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
  WHERE m.workspace_id = p_workspace AND m.status = 'active' AND w.status IN ('active', 'read_only')
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA authz FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.workspace_id(), authz.user_id() TO app, worker;
GRANT EXECUTE ON FUNCTION
  authz.my_role(), authz.my_workspaces(), authz.readable_rooms(), authz.joined_rooms(), authz.postable_rooms(),
  authz.append_event(uuid, uuid, text, uuid, uuid), authz.notify_user(uuid, uuid, text), authz.notify_workspace(uuid, text),
  authz.peek_invite(bytea),
  authz.create_workspace(uuid, text, text, text, text, uuid, text, bytea, boolean),
  authz.accept_invite(bytea, text), authz.create_room(uuid, text, text, text, uuid[]), authz.open_dm(uuid, uuid),
  authz.change_member(uuid, text, text, boolean), authz.room_audience(uuid, uuid), authz.active_members(uuid)
  TO app;
