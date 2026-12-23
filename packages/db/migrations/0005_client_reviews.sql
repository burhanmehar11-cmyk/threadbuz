-- Client reviews. A deliverable is one piece of work that one client decides on. Each of its versions goes to one
-- mailbox, is frozen from the moment it is sent, and gets one decision at most.
-- Staff read these tables through row security and change them only through the functions below. The client's side has
-- a login, a schema and sign-in tables of its own, and learns nothing but what a few functions answer.

------------------------------------------------------------------ tables

-- One client of the workspace. Everyone in it can see the name. What the client was sent is only visible to those who
-- can read the conversation it came from.
CREATE TABLE projects (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80 AND label = btrim(label) AND label !~ '[[:cntrl:]]'),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Takes no new requests, and gives its place in the plan back.
  archived_at timestamptz,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES memberships (workspace_id, user_id)
);
CREATE UNIQUE INDEX projects_label ON projects (workspace_id, lower(label));

CREATE TABLE deliverables (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  -- Where the request came from. Deleting a message empties its row and leaves it in place.
  message_id uuid NOT NULL,
  project_id uuid NOT NULL,
  -- Who follows it up.
  owner_id uuid NOT NULL,
  created_by uuid NOT NULL,
  -- Chosen by the browser, so a request whose answer was lost finds what it created.
  request_id uuid NOT NULL,
  request_digest bytea NOT NULL,
  -- For the team only. The whole of that day counts, in the workspace's time zone.
  due_on date,
  -- Nobody has to follow it up any more. Preparing another version opens it again.
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, room_id, id),
  UNIQUE (workspace_id, created_by, request_id),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id),
  FOREIGN KEY (workspace_id, owner_id) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES memberships (workspace_id, user_id)
);
CREATE INDEX deliverables_by_message ON deliverables (message_id);
CREATE INDEX deliverables_by_activity ON deliverables (workspace_id, updated_at DESC, id DESC);
CREATE INDEX deliverables_by_project ON deliverables (workspace_id, project_id);
CREATE INDEX deliverables_by_owner ON deliverables (workspace_id, owner_id);

-- The picture of a version, whatever becomes of the message it was taken from. Both can stand for the same bytes. Those
-- are never changed, and go when nothing refers to them any more.
CREATE TABLE review_assets (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  deliverable_id uuid NOT NULL,
  object_key text NOT NULL,
  preview_key text,
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  size bigint NOT NULL CHECK (size > 0),
  -- What it takes of the plan: picture and preview.
  bytes bigint NOT NULL CHECK (bytes >= size),
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  digest bytea NOT NULL CHECK (octet_length(digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, room_id, deliverable_id, id),
  FOREIGN KEY (workspace_id, room_id, deliverable_id) REFERENCES deliverables (workspace_id, room_id, id) ON DELETE CASCADE
);
CREATE INDEX review_assets_object ON review_assets (object_key);
CREATE INDEX review_assets_preview ON review_assets (preview_key) WHERE preview_key IS NOT NULL;

CREATE TABLE review_versions (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  deliverable_id uuid NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal > 0),
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'pending', 'approved', 'changes_requested', 'withdrawn', 'superseded', 'expired')),
  -- Counts the changes to a draft, so nobody sends or overwrites words they haven't seen.
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120 AND title = btrim(title) AND title !~ '[[:cntrl:]]'),
  caption text NOT NULL CHECK (char_length(caption) <= 4000),
  asset_id uuid,
  reviewer_email text NOT NULL CHECK (reviewer_email = lower(reviewer_email) AND char_length(reviewer_email) BETWEEN 3 AND 254),
  author_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Set when it is sent.
  send_key uuid,
  sent_by uuid,
  sent_at timestamptz,
  expires_at timestamptz,
  -- SHA-256 of what was sent: the title, the caption and the SHA-256 of the picture, one below the other.
  digest bytea CHECK (octet_length(digest) = 32),
  reminded_at timestamptz,
  -- Set when it stops waiting, for whatever reason.
  ended_at timestamptz,
  UNIQUE (workspace_id, room_id, deliverable_id, id),
  UNIQUE (deliverable_id, ordinal),
  FOREIGN KEY (workspace_id, room_id, deliverable_id) REFERENCES deliverables (workspace_id, room_id, id) ON DELETE CASCADE,
  -- Checked at the end of the transaction, because both sides can go together.
  FOREIGN KEY (workspace_id, room_id, deliverable_id, asset_id) REFERENCES review_assets (workspace_id, room_id, deliverable_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (workspace_id, author_id) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, sent_by) REFERENCES memberships (workspace_id, user_id),
  CHECK (caption <> '' OR asset_id IS NOT NULL),
  CHECK (state = 'draft' OR (send_key, sent_by, sent_at, expires_at, digest) IS NOT NULL),
  CHECK (state <> 'draft' OR (send_key, sent_by, sent_at, expires_at, digest) IS NULL),
  CHECK ((ended_at IS NULL) = (state IN ('draft', 'pending')))
);
-- One piece of work waits for one decision, and is prepared once at a time.
CREATE UNIQUE INDEX review_versions_draft ON review_versions (deliverable_id) WHERE state = 'draft';
CREATE UNIQUE INDEX review_versions_pending ON review_versions (deliverable_id) WHERE state = 'pending';
CREATE INDEX review_versions_expiry ON review_versions (expires_at) WHERE state = 'pending';
CREATE INDEX review_versions_sent ON review_versions (workspace_id, sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX review_versions_asset ON review_versions (asset_id) WHERE asset_id IS NOT NULL;

-- A link to one version. Only its digest is kept. It opens nothing by itself: the mailbox has to prove itself as well.
CREATE TABLE review_grants (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  deliverable_id uuid NOT NULL,
  version_id uuid NOT NULL,
  locator_digest bytea NOT NULL UNIQUE CHECK (octet_length(locator_digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (version_id, id),
  FOREIGN KEY (workspace_id, room_id, deliverable_id, version_id) REFERENCES review_versions (workspace_id, room_id, deliverable_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX review_grants_live ON review_grants (version_id) WHERE revoked_at IS NULL;

CREATE TABLE decisions (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  deliverable_id uuid NOT NULL,
  version_id uuid NOT NULL UNIQUE,
  grant_id uuid NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('approved', 'changes_requested')),
  feedback text NOT NULL CHECK (char_length(feedback) <= 2000),
  -- The mailbox that proved itself with a code.
  email text NOT NULL,
  -- Of what was in front of the client, equal to the version's.
  digest bytea NOT NULL CHECK (octet_length(digest) = 32),
  request_key uuid NOT NULL,
  -- The line in the conversation that reports it.
  message_id uuid NOT NULL UNIQUE,
  decided_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, room_id, deliverable_id, version_id) REFERENCES review_versions (workspace_id, room_id, deliverable_id, id) ON DELETE CASCADE,
  FOREIGN KEY (version_id, grant_id) REFERENCES review_grants (version_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (outcome = 'approved' OR feedback <> '')
);
CREATE INDEX decisions_by_workspace ON decisions (workspace_id, room_id, deliverable_id);

------------------------------------------------------------------ invariants

-- What was sent stays as it was sent. Only what happens to it is written down, and each step only once.
CREATE FUNCTION authz.guard_review_version() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.state = 'draft' THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id AND status <> 'deleting') THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.workspace_id, NEW.room_id, NEW.deliverable_id, NEW.ordinal, NEW.revision, NEW.title, NEW.caption, NEW.asset_id, NEW.reviewer_email, NEW.author_id,
      NEW.created_at, NEW.send_key, NEW.sent_by, NEW.sent_at, NEW.expires_at, NEW.digest)
     IS DISTINCT FROM
     (OLD.id, OLD.workspace_id, OLD.room_id, OLD.deliverable_id, OLD.ordinal, OLD.revision, OLD.title, OLD.caption, OLD.asset_id, OLD.reviewer_email, OLD.author_id,
      OLD.created_at, OLD.send_key, OLD.sent_by, OLD.sent_at, OLD.expires_at, OLD.digest)
     OR NEW.state = 'draft' OR (OLD.state <> 'pending' AND (NEW.state, NEW.ended_at) IS DISTINCT FROM (OLD.state, OLD.ended_at)) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_review_version BEFORE UPDATE OR DELETE ON review_versions FOR EACH ROW EXECUTE FUNCTION authz.guard_review_version();

-- A decision is written once. It goes only with the whole workspace.
CREATE FUNCTION authz.guard_decision() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id AND status <> 'deleting') THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER guard_decision BEFORE UPDATE OR DELETE ON decisions FOR EACH ROW EXECUTE FUNCTION authz.guard_decision();

-- A picture is replaced by another one, never changed.
CREATE FUNCTION authz.guard_review_asset() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
END $$;
CREATE TRIGGER guard_review_asset BEFORE UPDATE ON review_assets FOR EACH ROW EXECUTE FUNCTION authz.guard_review_asset();

-- As before, and new: lines the system wrote belong to nobody. Nobody writes one by hand, changes it or takes it away.
CREATE OR REPLACE FUNCTION authz.guard_message() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.root_id IS NOT NULL AND EXISTS (SELECT 1 FROM messages WHERE id = NEW.root_id AND root_id IS NOT NULL) THEN
      RAISE EXCEPTION 'nested_reply' USING ERRCODE = 'TB400';
    END IF;
    IF current_user = 'app' AND NEW.kind <> 'user' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
    RETURN NEW;
  END IF;
  IF current_user = 'app' AND (OLD.sender_id IS DISTINCT FROM authz.user_id() OR OLD.kind <> 'user')
     AND (NEW.body, NEW.edited_at, NEW.deleted_at) IS DISTINCT FROM (OLD.body, OLD.edited_at, OLD.deleted_at) THEN
    RAISE EXCEPTION 'not_author' USING ERRCODE = 'TB403';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND (NEW.deleted_at IS NULL OR NEW.body <> '') THEN
    RAISE EXCEPTION 'message_deleted' USING ERRCODE = 'TB409';
  END IF;
  RETURN NEW;
END $$;

------------------------------------------------------------------ pictures

-- Every reference counts in full, although the bytes are stored once: the picture stays when its message goes.
CREATE FUNCTION authz.count_review_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE usage SET storage_bytes = storage_bytes + CASE TG_OP WHEN 'INSERT' THEN NEW.bytes ELSE -OLD.bytes END, updated_at = now()
    WHERE workspace_id = coalesce(NEW.workspace_id, OLD.workspace_id);
  RETURN NULL;
END $$;
CREATE TRIGGER count_review_asset AFTER INSERT OR DELETE ON review_assets FOR EACH ROW EXECUTE FUNCTION authz.count_review_asset();

CREATE OR REPLACE FUNCTION authz.known_object(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM files WHERE object_key = p_key OR preview_key = p_key)
    OR EXISTS (SELECT 1 FROM review_assets WHERE object_key = p_key) OR EXISTS (SELECT 1 FROM review_assets WHERE preview_key = p_key)
$$;

-- However the last reference to some bytes goes, they go too. Counting ran before this and holds the usage row of the
-- workspace, so of a message and a draft deleted at the same moment the second one sees that the first is gone.
CREATE OR REPLACE FUNCTION authz.discard_file() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO discarded_objects (key)
    SELECT DISTINCT k.key FROM (SELECT object_key AS key FROM gone UNION ALL SELECT preview_key FROM gone) AS k WHERE k.key IS NOT NULL AND NOT authz.known_object(k.key)
    ON CONFLICT DO NOTHING;
  IF FOUND THEN
    INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES (gen_random_uuid(), 'maintenance', 'files.purge', 'purge:' || gen_random_uuid());
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER discard_review_asset AFTER DELETE ON review_assets REFERENCING OLD TABLE AS gone
  FOR EACH STATEMENT EXECUTE FUNCTION authz.discard_file();

------------------------------------------------------------------ steps shared by the functions below
-- None of these is granted to anyone. Order of locks everywhere: the plan, the deliverable, its versions, the client,
-- the room, messages, files, and what the workspace stores last.

-- Who may ask clients at all. Owners and admins always, members when they were given the right.
CREATE FUNCTION authz.may_share() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m WHERE m.workspace_id = authz.workspace_id() AND m.user_id = authz.user_id()
      AND (m.can_share OR m.role IN ('owner', 'admin')) AND authz.my_role() IS NOT NULL)
$$;

-- Refuses unless this person may send something from this conversation to a client, with a reason to act on.
CREATE FUNCTION authz.require_sharing(p_room uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r rooms%ROWTYPE; w workspaces%ROWTYPE;
BEGIN
  SELECT * INTO r FROM rooms WHERE workspace_id = authz.workspace_id() AND id = p_room AND id IN (SELECT authz.readable_rooms());
  IF r.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  SELECT * INTO w FROM workspaces WHERE id = r.workspace_id;
  IF w.status <> 'active' THEN RAISE EXCEPTION 'workspace_read_only' USING ERRCODE = 'TB409'; END IF;
  IF r.archived_at IS NOT NULL THEN RAISE EXCEPTION 'room_archived' USING ERRCODE = 'TB409'; END IF;
  -- Direct messages are never shared.
  IF r.kind = 'dm' OR NOT r.sharing_enabled OR NOT w.sharing_enabled THEN RAISE EXCEPTION 'sharing_disabled' USING ERRCODE = 'TB403'; END IF;
  IF r.id NOT IN (SELECT authz.joined_rooms()) OR NOT authz.may_share() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
END $$;

-- One order for everyone: the deliverable first, then its version.
CREATE FUNCTION authz.lock_review(p_version uuid) RETURNS review_versions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v review_versions%ROWTYPE;
BEGIN
  PERFORM 1 FROM deliverables d JOIN review_versions x ON x.deliverable_id = d.id
    WHERE x.id = p_version AND d.workspace_id = authz.workspace_id() AND d.room_id IN (SELECT authz.readable_rooms()) FOR UPDATE OF d;
  SELECT * INTO v FROM review_versions WHERE id = p_version AND workspace_id = authz.workspace_id() AND room_id IN (SELECT authz.readable_rooms()) FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  RETURN v;
END $$;

-- Taking something back is open to everyone who had a part in it, also where sharing is switched off by now.
CREATE FUNCTION authz.require_review_part(v review_versions) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF v.room_id NOT IN (SELECT authz.joined_rooms()) OR NOT (authz.may_share() OR authz.user_id() IN (v.author_id, v.sent_by)
     OR EXISTS (SELECT 1 FROM deliverables WHERE id = v.deliverable_id AND owner_id = authz.user_id())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
END $$;

-- Everyone who can read the conversation learns that the state shown on the message changed.
CREATE FUNCTION authz.announce_review(p_deliverable uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d deliverables%ROWTYPE; v_seq bigint;
BEGIN
  UPDATE deliverables SET updated_at = now() WHERE id = p_deliverable RETURNING * INTO d;
  v_seq := authz.append_event(d.workspace_id, d.room_id, 'message.review', d.message_id, p_actor);
  UPDATE messages SET updated_seq = v_seq WHERE workspace_id = d.workspace_id AND room_id = d.room_id AND id = d.message_id;
  -- For lists that go across conversations. It names nothing.
  PERFORM authz.notify_workspace(d.workspace_id, 'reviews');
END $$;

-- Ends the wait for an answer. Links to it stop working.
CREATE FUNCTION authz.close_review(p_version uuid, p_state text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE review_versions SET state = p_state, ended_at = CASE p_state WHEN 'expired' THEN expires_at ELSE now() END WHERE id = p_version AND state = 'pending';
  UPDATE review_grants SET revoked_at = now() WHERE version_id = p_version AND revoked_at IS NULL
$$;

-- Takes a picture of the conversation into a deliverable: one that was sent there, or one's own that wasn't sent.
CREATE FUNCTION authz.adopt_file(p_file uuid, p_asset uuid, p_deliverable uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE f files%ROWTYPE; d deliverables%ROWTYPE;
BEGIN
  SELECT * INTO d FROM deliverables WHERE id = p_deliverable;
  -- Held to the end, so whoever deletes this file at the same moment waits, and then finds the new reference.
  SELECT * INTO f FROM files WHERE workspace_id = d.workspace_id AND room_id = d.room_id AND id = p_file AND state = 'ready'
    AND (message_id IS NOT NULL OR owner_id = authz.user_id()) FOR KEY SHARE;
  IF f.id IS NULL THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO review_assets (id, workspace_id, room_id, deliverable_id, object_key, preview_key, mime, size, bytes, width, height, digest)
    VALUES (p_asset, d.workspace_id, d.room_id, d.id, f.object_key, f.preview_key, f.mime, f.size, f.bytes, f.width, f.height, f.digest);
  -- The server stores nothing new, so only the plan has a say.
  PERFORM authz.check_storage(d.workspace_id, NULL);
END $$;

CREATE FUNCTION authz.drop_unused_asset(p_asset uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM review_assets a WHERE a.id = p_asset AND NOT EXISTS (SELECT 1 FROM review_versions v WHERE v.asset_id = a.id)
$$;

-- Requests sent in the current period of the plan. A trial has one period, everyone else a month counted from the start.
CREATE FUNCTION authz.reviews_used(p_workspace uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*) FROM entitlements e JOIN review_versions v ON v.workspace_id = e.workspace_id
  WHERE e.workspace_id = p_workspace AND v.sent_at >= e.period_start + CASE e.tier WHEN 'trial' THEN interval '0' ELSE
    make_interval(months => (extract(year FROM age(now(), e.period_start)) * 12 + extract(month FROM age(now(), e.period_start)))::integer) END
$$;

------------------------------------------------------------------ clients of the workspace

CREATE FUNCTION authz.check_projects(p_workspace uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT coalesce((SELECT count(*) FROM projects WHERE workspace_id = p_workspace AND archived_at IS NULL) <=
     (SELECT project_limit FROM entitlements WHERE workspace_id = p_workspace), false) THEN
    RAISE EXCEPTION 'project_limit' USING ERRCODE = 'TB409';
  END IF;
END $$;

-- Finds a client by name, or adds it while the plan has room for one more. Capital letters make no difference. The
-- caller holds the lock on the plan.
CREATE FUNCTION authz.open_project(p_id uuid, p_label text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); p projects%ROWTYPE;
BEGIN
  SELECT * INTO p FROM projects WHERE workspace_id = v_workspace AND lower(label) = lower(p_label);
  IF p.archived_at IS NOT NULL THEN RAISE EXCEPTION 'project_archived' USING ERRCODE = 'TB409'; END IF;
  IF p.id IS NOT NULL THEN RETURN p.id; END IF;
  INSERT INTO projects (id, workspace_id, label, created_by) VALUES (p_id, v_workspace, p_label, authz.user_id());
  PERFORM authz.check_projects(v_workspace);
  PERFORM authz.notify_workspace(v_workspace, 'projects');
  RETURN p_id;
END $$;

-- A client is known through its requests. It goes with the last one, and gives its place in the plan back. The caller
-- holds the lock on the plan, so nobody opens a request for it at the same moment.
CREATE FUNCTION authz.drop_unused_project(p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM projects p WHERE p.id = p_project AND NOT EXISTS (SELECT 1 FROM deliverables d WHERE d.workspace_id = p.workspace_id AND d.project_id = p.id);
  IF FOUND THEN PERFORM authz.notify_workspace(authz.workspace_id(), 'projects'); END IF;
END $$;

-- Null leaves something as it is. Requests that are already with the client stay open when it is archived.
CREATE FUNCTION authz.change_project(p_project uuid, p_label text, p_archived boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id();
BEGIN
  IF NOT authz.may_share() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = v_workspace AND status = 'active') THEN RAISE EXCEPTION 'workspace_read_only' USING ERRCODE = 'TB409'; END IF;
  PERFORM 1 FROM entitlements WHERE workspace_id = v_workspace FOR UPDATE;
  UPDATE projects SET label = coalesce(p_label, label), archived_at = CASE p_archived WHEN true THEN coalesce(archived_at, now()) WHEN false THEN NULL ELSE archived_at END
    WHERE workspace_id = v_workspace AND id = p_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  IF p_archived = false THEN PERFORM authz.check_projects(v_workspace); END IF;
  PERFORM authz.notify_workspace(v_workspace, 'projects');
END $$;

------------------------------------------------------------------ preparing a version

-- Opens a request from a message. What the client will see is copied, so nothing that happens to the message reaches it.
-- The same request again returns what the first one created.
CREATE FUNCTION authz.create_review(p_deliverable uuid, p_version uuid, p_request uuid, p_digest bytea, p_message uuid, p_project uuid, p_client text, p_due date,
  p_title text, p_caption text, p_email text, p_file uuid, p_asset uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_user uuid := authz.user_id(); d deliverables%ROWTYPE; m messages%ROWTYPE;
BEGIN
  PERFORM 1 FROM entitlements WHERE workspace_id = v_workspace FOR UPDATE;
  SELECT * INTO d FROM deliverables WHERE workspace_id = v_workspace AND created_by = v_user AND request_id = p_request;
  IF d.request_digest <> p_digest THEN RAISE EXCEPTION 'idempotency_mismatch' USING ERRCODE = 'TB409'; END IF;
  IF d.id IS NOT NULL THEN RETURN d.id; END IF;

  SELECT * INTO m FROM messages WHERE workspace_id = v_workspace AND id = p_message AND room_id IN (SELECT authz.readable_rooms());
  IF m.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM authz.require_sharing(m.room_id);
  IF m.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'message_deleted' USING ERRCODE = 'TB409'; END IF;
  IF m.kind <> 'user' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;

  INSERT INTO deliverables (id, workspace_id, room_id, message_id, project_id, owner_id, created_by, request_id, request_digest, due_on)
    VALUES (p_deliverable, v_workspace, m.room_id, m.id, authz.open_project(p_project, p_client), v_user, v_user, p_request, p_digest, p_due);
  INSERT INTO review_versions (id, workspace_id, room_id, deliverable_id, ordinal, title, caption, asset_id, reviewer_email, author_id)
    VALUES (p_version, v_workspace, m.room_id, p_deliverable, 1, p_title, p_caption, CASE WHEN p_file IS NULL THEN NULL ELSE p_asset END, p_email, v_user);
  PERFORM authz.announce_review(p_deliverable, v_user);
  IF p_file IS NOT NULL THEN PERFORM authz.adopt_file(p_file, p_asset, p_deliverable); END IF;
  RETURN p_deliverable;
END $$;

-- The next version starts as a copy of the latest one. If somebody has already begun it, that one is returned.
CREATE FUNCTION authz.draft_review(p_deliverable uuid, p_version uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d deliverables%ROWTYPE; v review_versions%ROWTYPE;
BEGIN
  SELECT * INTO d FROM deliverables WHERE workspace_id = authz.workspace_id() AND id = p_deliverable AND room_id IN (SELECT authz.readable_rooms()) FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM authz.require_sharing(d.room_id);
  SELECT * INTO v FROM review_versions WHERE deliverable_id = d.id ORDER BY ordinal DESC LIMIT 1;
  IF v.state = 'draft' THEN RETURN v.id; END IF;
  PERFORM 1 FROM projects WHERE id = d.project_id AND archived_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_archived' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO review_versions (id, workspace_id, room_id, deliverable_id, ordinal, title, caption, asset_id, reviewer_email, author_id)
    VALUES (p_version, d.workspace_id, d.room_id, d.id, v.ordinal + 1, v.title, v.caption, v.asset_id, v.reviewer_email, authz.user_id());
  UPDATE deliverables SET closed_at = NULL WHERE id = d.id;
  PERFORM authz.announce_review(d.id, authz.user_id());
  RETURN p_version;
END $$;

-- p_image is 'keep', 'none' or 'file'.
CREATE FUNCTION authz.save_review(p_version uuid, p_revision integer, p_title text, p_caption text, p_email text, p_image text, p_file uuid, p_asset uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v review_versions%ROWTYPE;
BEGIN
  v := authz.lock_review(p_version);
  PERFORM authz.require_sharing(v.room_id);
  IF v.state <> 'draft' OR v.revision <> p_revision THEN RAISE EXCEPTION 'stale_version' USING ERRCODE = 'TB409'; END IF;
  IF p_caption = '' AND (p_image = 'none' OR p_image = 'keep' AND v.asset_id IS NULL) THEN RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'TB400'; END IF;
  UPDATE review_versions SET title = p_title, caption = p_caption, reviewer_email = p_email, revision = revision + 1, author_id = authz.user_id(),
    asset_id = CASE p_image WHEN 'keep' THEN asset_id WHEN 'file' THEN p_asset END WHERE id = p_version;
  PERFORM authz.announce_review(v.deliverable_id, authz.user_id());
  IF p_image = 'file' THEN PERFORM authz.adopt_file(p_file, p_asset, v.deliverable_id); END IF;
  IF p_image <> 'keep' THEN PERFORM authz.drop_unused_asset(v.asset_id); END IF;
END $$;

-- A draft leaves nothing behind. If it was all there was, the request goes with it.
CREATE FUNCTION authz.discard_review(p_version uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v review_versions%ROWTYPE; v_project uuid;
BEGIN
  PERFORM 1 FROM entitlements WHERE workspace_id = authz.workspace_id() FOR UPDATE;
  v := authz.lock_review(p_version);
  PERFORM authz.require_review_part(v);
  IF v.state <> 'draft' THEN RAISE EXCEPTION 'stale_version' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.announce_review(v.deliverable_id, authz.user_id());
  DELETE FROM review_versions WHERE id = p_version;
  PERFORM authz.drop_unused_asset(v.asset_id);
  DELETE FROM deliverables d WHERE d.id = v.deliverable_id AND NOT EXISTS (SELECT 1 FROM review_versions x WHERE x.deliverable_id = d.id) RETURNING d.project_id INTO v_project;
  PERFORM authz.drop_unused_project(v_project);
END $$;

-- What only the team sees of a request. Null leaves something as it is.
CREATE FUNCTION authz.change_deliverable(p_deliverable uuid, p_project uuid, p_client text, p_owner uuid, p_change_due boolean, p_due date, p_closed boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d deliverables%ROWTYPE; v_project uuid;
BEGIN
  IF p_client IS NOT NULL THEN PERFORM 1 FROM entitlements WHERE workspace_id = authz.workspace_id() FOR UPDATE; END IF;
  SELECT * INTO d FROM deliverables WHERE workspace_id = authz.workspace_id() AND id = p_deliverable AND room_id IN (SELECT authz.readable_rooms()) FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = d.workspace_id AND status = 'active') THEN RAISE EXCEPTION 'workspace_read_only' USING ERRCODE = 'TB409'; END IF;
  IF d.room_id NOT IN (SELECT authz.joined_rooms()) OR NOT (authz.may_share() OR d.owner_id = authz.user_id() AND p_client IS NULL) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
  IF p_owner IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM room_members rm JOIN memberships m ON m.workspace_id = rm.workspace_id AND m.user_id = rm.user_id AND m.status = 'active'
    WHERE rm.room_id = d.room_id AND rm.user_id = p_owner) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404';
  END IF;
  -- What still waits for the client, or for being sent, is not finished.
  IF p_closed AND EXISTS (SELECT 1 FROM review_versions WHERE deliverable_id = d.id AND (state = 'draft' OR state = 'pending' AND expires_at > now())) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
  END IF;
  v_project := CASE WHEN p_client IS NULL THEN d.project_id ELSE authz.open_project(p_project, p_client) END;
  UPDATE deliverables SET project_id = v_project, owner_id = coalesce(p_owner, owner_id), due_on = CASE WHEN p_change_due THEN p_due ELSE due_on END,
    closed_at = CASE p_closed WHEN true THEN coalesce(closed_at, now()) WHEN false THEN NULL ELSE closed_at END WHERE id = d.id;
  IF v_project <> d.project_id THEN PERFORM authz.drop_unused_project(d.project_id); END IF;
  PERFORM authz.announce_review(d.id, authz.user_id());
END $$;

------------------------------------------------------------------ sending and taking back

-- Freezes a draft and opens it for one mailbox. The person confirms the mailbox and the state they saw. Returns false
-- when this very request was carried out before.
CREATE FUNCTION authz.send_review(p_version uuid, p_revision integer, p_email text, p_key uuid, p_grant uuid, p_locator bytea, p_days integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_limit integer; v review_versions%ROWTYPE;
BEGIN
  SELECT review_limit INTO v_limit FROM entitlements WHERE workspace_id = v_workspace FOR UPDATE;
  v := authz.lock_review(p_version);
  IF v.send_key = p_key THEN RETURN false; END IF;
  PERFORM authz.require_sharing(v.room_id);
  IF v.state <> 'draft' OR v.revision <> p_revision OR v.reviewer_email <> p_email THEN RAISE EXCEPTION 'stale_version' USING ERRCODE = 'TB409'; END IF;
  PERFORM 1 FROM deliverables d JOIN projects p ON p.id = d.project_id WHERE d.id = v.deliverable_id AND p.archived_at IS NULL FOR SHARE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_archived' USING ERRCODE = 'TB409'; END IF;
  IF NOT coalesce(authz.reviews_used(v_workspace) < v_limit, false) THEN RAISE EXCEPTION 'review_limit' USING ERRCODE = 'TB409'; END IF;

  -- The version before it can no longer be decided on.
  PERFORM authz.close_review(x.id, CASE WHEN x.expires_at <= now() THEN 'expired' ELSE 'superseded' END)
    FROM review_versions x WHERE x.deliverable_id = v.deliverable_id AND x.state = 'pending';
  UPDATE review_versions SET state = 'pending', send_key = p_key, sent_by = authz.user_id(), sent_at = now(), expires_at = now() + make_interval(days => p_days),
    digest = sha256(convert_to(title || E'\n' || caption || E'\n' || coalesce((SELECT encode(a.digest, 'hex') FROM review_assets a WHERE a.id = asset_id), ''), 'UTF8'))
    WHERE id = p_version;
  INSERT INTO review_grants (id, workspace_id, room_id, deliverable_id, version_id, locator_digest) VALUES (p_grant, v_workspace, v.room_id, v.deliverable_id, v.id, p_locator);
  PERFORM authz.announce_review(v.deliverable_id, authz.user_id());
  RETURN true;
END $$;

-- A new link to the same version for the same mailbox. The one before stops working.
CREATE FUNCTION authz.renew_review(p_version uuid, p_grant uuid, p_locator bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v review_versions%ROWTYPE;
BEGIN
  v := authz.lock_review(p_version);
  PERFORM authz.require_sharing(v.room_id);
  IF v.state <> 'pending' OR v.expires_at <= now() THEN RAISE EXCEPTION 'review_closed' USING ERRCODE = 'TB409'; END IF;
  UPDATE review_grants SET revoked_at = now() WHERE version_id = v.id AND revoked_at IS NULL;
  INSERT INTO review_grants (id, workspace_id, room_id, deliverable_id, version_id, locator_digest) VALUES (p_grant, v.workspace_id, v.room_id, v.deliverable_id, v.id, p_locator);
  PERFORM authz.announce_review(v.deliverable_id, authz.user_id());
END $$;

-- Returns false when it was withdrawn before.
CREATE FUNCTION authz.withdraw_review(p_version uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v review_versions%ROWTYPE;
BEGIN
  v := authz.lock_review(p_version);
  PERFORM authz.require_review_part(v);
  IF v.state = 'withdrawn' THEN RETURN false; END IF;
  IF v.state <> 'pending' OR v.expires_at <= now() THEN RAISE EXCEPTION 'review_closed' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.close_review(v.id, 'withdrawn');
  PERFORM authz.announce_review(v.deliverable_id, authz.user_id());
  RETURN true;
END $$;

-- Whether the letter with the current link has left. The queue forgets finished work after a week.
CREATE FUNCTION authz.letter_state(p_version uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE j.state WHEN 'done' THEN 'sent' WHEN 'failed' THEN 'failed' WHEN 'cancelled' THEN NULL ELSE 'queued' END
  FROM review_grants g JOIN outbox_jobs j ON j.dedupe_key = 'review.invite:' || g.id
  WHERE g.version_id = p_version AND g.revoked_at IS NULL AND g.workspace_id = authz.workspace_id() AND g.room_id IN (SELECT authz.readable_rooms())
$$;

------------------------------------------------------------------ what a link stands for

-- Everything the client's side does starts from this one answer, worked out at that moment: 'pending' can be decided on,
-- 'approved' and 'changes_requested' can be read again, and everything else shows nothing of the work.
CREATE FUNCTION authz.grant_state(p_grant uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN w.status NOT IN ('active', 'read_only') OR NOT w.sharing_enabled OR NOT r.sharing_enabled THEN 'unavailable'
    WHEN v.state IN ('withdrawn', 'superseded') THEN v.state
    WHEN v.expires_at <= now() THEN 'expired'
    WHEN g.revoked_at IS NOT NULL THEN 'renewed'
    ELSE v.state END
  FROM review_grants g JOIN review_versions v ON v.id = g.version_id JOIN rooms r ON r.id = v.room_id JOIN workspaces w ON w.id = v.workspace_id
  WHERE g.id = p_grant
$$;

------------------------------------------------------------------ the client's side
-- Its login can reach these two schemas and nothing else. Every function takes the link and the identity that proved
-- its mailbox for exactly this link.

CREATE SCHEMA portal;
REVOKE ALL ON SCHEMA portal FROM PUBLIC;
GRANT USAGE ON SCHEMA portal TO review_portal;

CREATE FUNCTION portal.take(p_key text, p_max integer, p_window_seconds integer) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT authz.take(p_key, p_max, p_window_seconds) $$;

-- Whom a link belongs to, for checking a code.
CREATE FUNCTION portal.find(p_locator bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT id FROM review_grants WHERE locator_digest = p_locator $$;

-- What a request for a code leads to: a code, a letter saying that the request is closed, or nothing. Where that goes is
-- never told, and neither is that the mailbox, the workspace or the server has had enough mail for an hour.
CREATE FUNCTION portal.admit(p_locator bytea) RETURNS TABLE (grant_id uuid, letter text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_grant uuid; v_workspace uuid; v_email text;
BEGIN
  SELECT g.id, g.workspace_id, v.reviewer_email INTO v_grant, v_workspace, v_email
    FROM review_grants g JOIN review_versions v ON v.id = g.version_id WHERE g.locator_digest = p_locator;
  IF v_grant IS NULL THEN RETURN; END IF;
  IF authz.take('review-mail:' || encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), 5, 3600) > 0 THEN RETURN; END IF;
  IF authz.take('review-mail:' || v_workspace, 300, 3600) > 0 THEN RETURN; END IF;
  IF authz.take('review-mail', 2000, 3600) > 0 THEN RETURN; END IF;
  RETURN QUERY SELECT v_grant, CASE WHEN authz.grant_state(v_grant) IN ('pending', 'approved', 'changes_requested') THEN 'review.code' ELSE 'review.closed' END;
END $$;

-- The mailbox is looked up when the letter is written.
CREATE FUNCTION portal.queue_letter(p_grant uuid, p_letter text, p_job uuid, p_sealed bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data, sealed)
    SELECT p_job, g.workspace_id, 'auth', p_letter, p_letter || ':' || p_job, json_build_object('grantId', g.id), p_sealed
    FROM review_grants g WHERE g.id = p_grant AND p_letter IN ('review.code', 'review.closed')
$$;

-- All the client may know. The work itself only while the link stands for something they may see.
CREATE FUNCTION portal.view(p_grant uuid, p_locator bytea)
RETURNS TABLE (state text, email text, workspace text, version_id uuid, ordinal integer, title text, caption text, sent_at timestamptz, expires_at timestamptz,
  mime text, bytes bigint, width integer, height integer, feedback text, decided_at timestamptz, digest bytea, newer boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.state, v.reviewer_email, o.workspace, o.id, o.ordinal, o.title, o.caption, o.sent_at, o.expires_at,
    a.mime, a.size, a.width, a.height, c.feedback, c.decided_at, o.digest,
    EXISTS (SELECT 1 FROM review_versions n WHERE n.deliverable_id = v.deliverable_id AND n.ordinal > v.ordinal AND n.state <> 'draft' AND n.reviewer_email = v.reviewer_email)
  FROM review_grants g JOIN review_versions v ON v.id = g.version_id CROSS JOIN LATERAL (SELECT authz.grant_state(g.id) AS state) s
  LEFT JOIN LATERAL (SELECT x.*, w.name AS workspace FROM review_versions x JOIN workspaces w ON w.id = x.workspace_id
    WHERE x.id = v.id AND s.state IN ('pending', 'approved', 'changes_requested')) o ON true
  LEFT JOIN review_assets a ON a.id = o.asset_id LEFT JOIN decisions c ON c.version_id = o.id
  WHERE g.id = p_grant AND g.locator_digest = p_locator
$$;

CREATE FUNCTION portal.picture(p_grant uuid, p_locator bytea) RETURNS TABLE (object_key text, mime text, bytes bigint, title text, ordinal integer, digest bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.object_key, a.mime, a.size, v.title, v.ordinal, a.digest FROM review_grants g JOIN review_versions v ON v.id = g.version_id JOIN review_assets a ON a.id = v.asset_id
  WHERE g.id = p_grant AND g.locator_digest = p_locator AND authz.grant_state(g.id) IN ('pending', 'approved', 'changes_requested')
$$;

-- One decision, and everything that follows from it, or nothing at all. The same request again changes nothing. Returns
-- true for the first decision any client of the workspace made.
CREATE FUNCTION portal.decide(p_grant uuid, p_locator bytea, p_version uuid, p_outcome text, p_feedback text, p_key uuid, p_decision uuid, p_message uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d deliverables%ROWTYPE; v review_versions%ROWTYPE; c decisions%ROWTYPE; v_first boolean; v_root uuid; v_seq bigint;
BEGIN
  SELECT x.* INTO d FROM deliverables x JOIN review_grants g ON g.deliverable_id = x.id WHERE g.id = p_grant AND g.locator_digest = p_locator FOR UPDATE OF x;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  SELECT x.* INTO v FROM review_versions x JOIN review_grants g ON g.version_id = x.id WHERE g.id = p_grant FOR UPDATE OF x;
  SELECT * INTO c FROM decisions WHERE version_id = v.id;
  IF c.request_key = p_key AND c.grant_id = p_grant AND v.id = p_version AND c.outcome = p_outcome AND c.feedback = p_feedback THEN RETURN false; END IF;
  IF v.id <> p_version OR authz.grant_state(p_grant) <> 'pending' THEN RAISE EXCEPTION 'review_closed' USING ERRCODE = 'TB409'; END IF;

  v_first := NOT EXISTS (SELECT 1 FROM decisions WHERE workspace_id = d.workspace_id);
  INSERT INTO decisions (id, workspace_id, room_id, deliverable_id, version_id, grant_id, outcome, feedback, email, digest, request_key, message_id)
    VALUES (p_decision, d.workspace_id, d.room_id, d.id, v.id, p_grant, p_outcome, p_feedback, v.reviewer_email, v.digest, p_key, p_message);
  UPDATE review_versions SET state = p_outcome, ended_at = now() WHERE id = v.id;
  PERFORM authz.announce_review(d.id, NULL);

  -- A line in the thread of the message. The row needs a sender, and nobody can change it in their name.
  SELECT coalesce(root_id, id) INTO v_root FROM messages WHERE id = d.message_id;
  v_seq := authz.append_event(d.workspace_id, d.room_id, 'message.created', p_message, NULL);
  INSERT INTO messages (id, workspace_id, room_id, sender_id, kind, client_message_id, request_digest, root_id, body, created_seq, updated_seq)
    VALUES (p_message, d.workspace_id, d.room_id, d.owner_id, 'system', p_message, v.digest, v_root,
      format(CASE p_outcome WHEN 'approved' THEN 'The client approved version %s of “%s”.' ELSE 'The client asked for changes to version %s of “%s”.' END, v.ordinal, v.title)
        || CASE p_feedback WHEN '' THEN '' ELSE E'\n' || p_feedback END, v_seq, v_seq);
  UPDATE messages SET reply_count = reply_count + 1, last_reply_at = now(), updated_seq = v_seq WHERE workspace_id = d.workspace_id AND room_id = d.room_id AND id = v_root;

  INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id, detail)
    VALUES (gen_random_uuid(), d.workspace_id, 'reviewer', p_grant, 'review.decided', 'review', v.id::text, jsonb_build_object('version', v.ordinal, 'outcome', p_outcome));
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data)
    VALUES (gen_random_uuid(), d.workspace_id, 'notify', 'review.decided', 'review.decided:' || v.id, jsonb_build_object('versionId', v.id));
  RETURN v_first;
END $$;

------------------------------------------------------------------ letters and clean-up

-- What a letter about a request needs, read right before it is sent.
CREATE FUNCTION authz.review_letter(p_grant uuid) RETURNS TABLE (version_id uuid, email text, workspace text, title text, state text, expires_at timestamptz, reminded boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT v.id, v.reviewer_email, w.name, v.title, authz.grant_state(g.id), v.expires_at, v.reminded_at IS NOT NULL
  FROM review_grants g JOIN review_versions v ON v.id = g.version_id JOIN workspaces w ON w.id = g.workspace_id
  WHERE g.id = p_grant AND g.workspace_id = authz.workspace_id()
$$;

CREATE FUNCTION authz.mark_reminded(p_version uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE review_versions SET reminded_at = now() WHERE id = p_version AND workspace_id = authz.workspace_id() AND reminded_at IS NULL
$$;

-- For whoever follows the request up, as long as they are still in the conversation.
CREATE FUNCTION authz.decision_letter(p_version uuid) RETURNS TABLE (email text, workspace text, title text, ordinal integer, outcome text, deliverable_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.email, w.name, v.title, v.ordinal, c.outcome, d.id
  FROM decisions c JOIN review_versions v ON v.id = c.version_id JOIN deliverables d ON d.id = v.deliverable_id
  JOIN workspaces w ON w.id = d.workspace_id AND w.status IN ('active', 'read_only')
  JOIN memberships m ON m.workspace_id = d.workspace_id AND m.user_id = d.owner_id AND m.status = 'active'
  JOIN room_members rm ON rm.room_id = d.room_id AND rm.user_id = d.owner_id
  JOIN auth."user" u ON u.id = d.owner_id
  WHERE v.id = p_version AND w.id = authz.workspace_id()
$$;

------------------------------------------------------------------ sign-in of clients
-- Tables of the same library as for staff, in a schema of their own: the output of its generator for one-time codes. A
-- test fails if the installed library expects anything different. Each link has an identity of its own here, named after
-- the link and not after the mailbox, so a code or a session for one request is worth nothing for another.

CREATE SCHEMA review_auth;
REVOKE ALL ON SCHEMA review_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA review_auth TO review_portal;

create table review_auth."user" ("id" uuid default pg_catalog.gen_random_uuid() not null primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null, "image" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
create table review_auth."session" ("id" uuid default pg_catalog.gen_random_uuid() not null primary key, "expiresAt" timestamptz not null, "token" text not null unique, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null, "ipAddress" text, "userAgent" text, "userId" uuid not null references review_auth."user" ("id") on delete cascade);
create table review_auth."account" ("id" uuid default pg_catalog.gen_random_uuid() not null primary key, "accountId" text not null, "providerId" text not null, "userId" uuid not null references review_auth."user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, "scope" text, "password" text, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz not null);
create table review_auth."verification" ("id" uuid default pg_catalog.gen_random_uuid() not null primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamptz not null, "createdAt" timestamptz default CURRENT_TIMESTAMP not null, "updatedAt" timestamptz default CURRENT_TIMESTAMP not null);
create index "session_userId_idx" on review_auth."session" ("userId");
create index "account_userId_idx" on review_auth."account" ("userId");
create index "verification_identifier_idx" on review_auth."verification" ("identifier");

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA review_auth TO review_portal;

-- Writes down which requests ran out. Everyone who asked was told so from the first moment, whether this ran or not.
-- Also clears what remained of clients' sign-ins.
CREATE FUNCTION authz.expire_reviews() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE x record; v_count bigint := 0;
BEGIN
  FOR x IN SELECT v.id, v.workspace_id, v.deliverable_id, v.ordinal FROM review_versions v WHERE v.state = 'pending' AND v.expires_at <= now() ORDER BY v.expires_at LIMIT 200 LOOP
    -- One that somebody is working on has its turn next time.
    PERFORM 1 FROM deliverables WHERE id = x.deliverable_id FOR UPDATE SKIP LOCKED;
    CONTINUE WHEN NOT FOUND OR NOT EXISTS (SELECT 1 FROM review_versions WHERE id = x.id AND state = 'pending');
    PERFORM authz.close_review(x.id, 'expired');
    PERFORM authz.announce_review(x.deliverable_id, NULL);
    INSERT INTO audit_events (id, workspace_id, actor_kind, action, resource_type, resource_id, detail)
      VALUES (gen_random_uuid(), x.workspace_id, 'system', 'review.expired', 'review', x.id::text, jsonb_build_object('version', x.ordinal));
    v_count := v_count + 1;
  END LOOP;
  DELETE FROM review_auth."session" WHERE "expiresAt" < now();
  DELETE FROM review_auth."verification" WHERE "expiresAt" < now() - interval '1 day';
  DELETE FROM review_auth."user" u WHERE NOT EXISTS (SELECT 1 FROM review_auth."session" s WHERE s."userId" = u.id) AND u."createdAt" < now() - interval '1 day';
  RETURN v_count;
END $$;

------------------------------------------------------------------ row security

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE decisions ENABLE ROW LEVEL SECURITY;

CREATE POLICY read_projects ON projects FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IS NOT NULL);
CREATE POLICY read_deliverables ON deliverables FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY read_review_assets ON review_assets FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY read_review_versions ON review_versions FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY read_decisions ON decisions FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));

-- Reading only. Links are left out: nobody on the staff side has a use for them.
GRANT SELECT ON projects, deliverables, review_assets, review_versions, decisions TO app;

REVOKE ALL ON FUNCTION
  authz.guard_review_version(), authz.guard_decision(), authz.guard_review_asset(), authz.count_review_asset(), authz.may_share(), authz.require_sharing(uuid),
  authz.lock_review(uuid), authz.require_review_part(review_versions), authz.announce_review(uuid, uuid), authz.close_review(uuid, text), authz.adopt_file(uuid, uuid, uuid),
  authz.drop_unused_asset(uuid), authz.reviews_used(uuid), authz.check_projects(uuid), authz.open_project(uuid, text), authz.drop_unused_project(uuid), authz.change_project(uuid, text, boolean),
  authz.create_review(uuid, uuid, uuid, bytea, uuid, uuid, text, date, text, text, text, uuid, uuid), authz.draft_review(uuid, uuid),
  authz.save_review(uuid, integer, text, text, text, text, uuid, uuid), authz.discard_review(uuid), authz.change_deliverable(uuid, uuid, text, uuid, boolean, date, boolean),
  authz.send_review(uuid, integer, text, uuid, uuid, bytea, integer), authz.renew_review(uuid, uuid, bytea), authz.withdraw_review(uuid), authz.letter_state(uuid), authz.grant_state(uuid),
  authz.review_letter(uuid), authz.mark_reminded(uuid), authz.decision_letter(uuid), authz.expire_reviews()
  FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA portal FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  authz.change_project(uuid, text, boolean),
  authz.create_review(uuid, uuid, uuid, bytea, uuid, uuid, text, date, text, text, text, uuid, uuid), authz.draft_review(uuid, uuid),
  authz.save_review(uuid, integer, text, text, text, text, uuid, uuid), authz.discard_review(uuid), authz.change_deliverable(uuid, uuid, text, uuid, boolean, date, boolean),
  authz.send_review(uuid, integer, text, uuid, uuid, bytea, integer), authz.renew_review(uuid, uuid, bytea), authz.withdraw_review(uuid), authz.letter_state(uuid)
  TO app;
GRANT EXECUTE ON FUNCTION authz.review_letter(uuid), authz.mark_reminded(uuid), authz.decision_letter(uuid), authz.expire_reviews() TO worker;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA portal TO review_portal;
