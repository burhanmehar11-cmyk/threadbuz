-- More on a client's page: documents, pictures in both directions, questions with answers to pick from, and the logo and
-- the colour of the team.

-- A picture on a page, or the logo above all of them. The same rules as for the pictures of reviews: what stands here
-- counts in full, and the bytes go when nothing refers to them any more.
CREATE TABLE client_assets (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- Null for a logo.
  project_id uuid,
  -- The mailbox at the client that sends it. Null for the team's.
  person_id uuid,
  ready boolean NOT NULL DEFAULT false,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  object_key text NOT NULL,
  preview_key text,
  bytes bigint NOT NULL CHECK (bytes > 0),
  mime text CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  size bigint CHECK (size > 0),
  width integer CHECK (width > 0),
  height integer CHECK (height > 0),
  digest bytea CHECK (octet_length(digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT ready OR (mime, size, width, height, digest) IS NOT NULL),
  CHECK (person_id IS NULL OR project_id IS NOT NULL),
  FOREIGN KEY (workspace_id, project_id) REFERENCES client_pages (workspace_id, project_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, project_id, person_id) REFERENCES client_people (workspace_id, project_id, id)
);
CREATE INDEX client_assets_page ON client_assets (workspace_id, project_id, person_id);
CREATE INDEX client_assets_object ON client_assets (object_key);
CREATE INDEX client_assets_preview ON client_assets (preview_key) WHERE preview_key IS NOT NULL;
CREATE INDEX client_assets_open ON client_assets (created_at) WHERE NOT ready;

CREATE TABLE client_brands (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  tint text CHECK (tint ~ '^#[0-9a-f]{6}$'),
  logo_id uuid REFERENCES client_assets (id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX client_brands_logo ON client_brands (logo_id);

DO $$ DECLARE x record; BEGIN
  FOR x IN SELECT conname FROM pg_constraint WHERE conrelid = 'client_items'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '(kind = ANY|char_length\(body\)|person_id IS NULL\) OR|title <> )' LOOP
    EXECUTE format('ALTER TABLE client_items DROP CONSTRAINT %I', x.conname);
  END LOOP;
END $$;
ALTER TABLE client_items
  ADD COLUMN choices text[] NOT NULL DEFAULT '{}',
  ADD COLUMN asset_id uuid REFERENCES client_assets (id) DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT client_items_kind CHECK (kind IN ('news', 'step', 'link', 'question', 'message', 'doc', 'picture')),
  ADD CONSTRAINT client_items_body CHECK (char_length(body) <= CASE kind WHEN 'doc' THEN 20000 ELSE 4000 END),
  ADD CONSTRAINT client_items_writer CHECK ((author_id IS NULL) <> (person_id IS NULL) AND (person_id IS NULL OR kind IN ('message', 'picture'))),
  ADD CONSTRAINT client_items_words CHECK (title <> '' OR kind = 'message' AND body <> ''),
  ADD CONSTRAINT client_items_picture CHECK ((kind = 'picture') = (asset_id IS NOT NULL)),
  ADD CONSTRAINT client_items_choices CHECK (cardinality(choices) = 0 OR kind = 'question' AND cardinality(choices) BETWEEN 2 AND 10);
CREATE INDEX client_items_asset ON client_items (asset_id);

ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_brands ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_client_assets ON client_assets FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND ready
  AND (project_id IN (SELECT project_id FROM client_pages) OR project_id IS NULL AND (SELECT authz.my_role()) IS NOT NULL AND NOT (SELECT authz.am_guest())));
CREATE POLICY read_client_brands ON client_brands FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IS NOT NULL AND NOT (SELECT authz.am_guest()));
GRANT SELECT ON client_assets, client_brands TO app;

------------------------------------------------------------------ bytes

CREATE FUNCTION authz.count_client_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE usage SET storage_bytes = storage_bytes + CASE TG_OP WHEN 'DELETE' THEN 0 ELSE NEW.bytes END - CASE TG_OP WHEN 'INSERT' THEN 0 ELSE OLD.bytes END, updated_at = now()
    WHERE workspace_id = coalesce(NEW.workspace_id, OLD.workspace_id);
  RETURN NULL;
END $$;
CREATE TRIGGER count_client_asset AFTER INSERT OR DELETE OR UPDATE OF bytes ON client_assets FOR EACH ROW EXECUTE FUNCTION authz.count_client_asset();

CREATE OR REPLACE FUNCTION authz.known_object(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM files WHERE object_key = p_key OR preview_key = p_key)
    OR EXISTS (SELECT 1 FROM review_assets WHERE object_key = p_key) OR EXISTS (SELECT 1 FROM review_assets WHERE preview_key = p_key)
    OR EXISTS (SELECT 1 FROM client_assets WHERE object_key = p_key) OR EXISTS (SELECT 1 FROM client_assets WHERE preview_key = p_key)
$$;
CREATE TRIGGER discard_client_asset AFTER DELETE ON client_assets REFERENCING OLD TABLE AS gone FOR EACH STATEMENT EXECUTE FUNCTION authz.discard_file();

-- A picture goes with the place it stood in.
CREATE FUNCTION authz.drop_client_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM client_assets WHERE id = OLD.asset_id;
  RETURN NULL;
END $$;
CREATE TRIGGER drop_client_asset AFTER DELETE ON client_items FOR EACH ROW WHEN (OLD.asset_id IS NOT NULL) EXECUTE FUNCTION authz.drop_client_asset();
CREATE TRIGGER change_client_asset AFTER UPDATE OF asset_id ON client_items FOR EACH ROW WHEN (OLD.asset_id IS NOT NULL AND OLD.asset_id IS DISTINCT FROM NEW.asset_id) EXECUTE FUNCTION authz.drop_client_asset();

-- As before, and uploads of clients that never finished.
CREATE OR REPLACE FUNCTION authz.expire_files() RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM client_assets WHERE NOT ready AND created_at < now() - interval '1 hour';
  WITH gone AS (DELETE FROM files WHERE expires_at < now() RETURNING 1) SELECT count(*) FROM gone
$$;

-- Takes a picture of the conversation, or one of one's own that wasn't sent, onto a page or as a logo.
CREATE FUNCTION authz.adopt_client_file(p_asset uuid, p_project uuid, p_room uuid, p_file uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE f files%ROWTYPE;
BEGIN
  SELECT * INTO f FROM files WHERE workspace_id = authz.workspace_id() AND id = p_file AND state = 'ready' AND mime LIKE 'image/%'
    AND (owner_id = authz.user_id() AND message_id IS NULL OR room_id = p_room AND message_id IS NOT NULL) FOR KEY SHARE;
  IF f.id IS NULL THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO client_assets (id, workspace_id, project_id, ready, name, object_key, preview_key, bytes, mime, size, width, height, digest)
    VALUES (p_asset, f.workspace_id, p_project, true, f.name, f.object_key, f.preview_key, f.bytes, f.mime, f.size, f.width, f.height, f.digest);
  PERFORM authz.check_storage(f.workspace_id, NULL);
END $$;

------------------------------------------------------------------ the team's side

-- As authz.save_client_item, with everything a page can hold by now. A file belongs to a picture and can stay out of a change.
CREATE FUNCTION authz.put_client_item(p_project uuid, p_item uuid, p_kind text, p_title text, p_body text, p_url text, p_due date, p_choices text[], p_file uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i client_items%ROWTYPE; v_asset uuid; v_room uuid;
BEGIN
  PERFORM authz.require_page(p_project, true);
  SELECT * INTO i FROM client_items WHERE id = p_item;
  IF i.id IS NOT NULL AND (i.project_id <> p_project OR i.kind <> p_kind OR i.author_id IS NULL) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  IF i.answer IS NOT NULL OR i.kind = 'message' THEN
    IF (i.title, i.body, i.choices) IS DISTINCT FROM (p_title, p_body, p_choices) THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
    RETURN;
  END IF;
  v_asset := i.asset_id;
  IF p_kind = 'picture' AND p_file IS NOT NULL THEN
    SELECT room_id INTO v_room FROM client_pages WHERE project_id = p_project;
    v_asset := gen_random_uuid();
    PERFORM authz.adopt_client_file(v_asset, p_project, v_room, p_file);
  END IF;
  IF p_kind = 'picture' AND v_asset IS NULL THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  IF i.id IS NULL THEN
    IF (SELECT count(*) FROM client_items WHERE project_id = p_project) >= 1000 THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
    INSERT INTO client_items (id, workspace_id, project_id, kind, author_id, title, body, url, due_on, choices, asset_id, created_at)
      VALUES (p_item, authz.workspace_id(), p_project, p_kind, authz.user_id(), p_title, p_body, p_url, p_due, p_choices, v_asset, clock_timestamp());
  ELSE UPDATE client_items SET title = p_title, body = p_body, url = p_url, due_on = p_due, choices = p_choices, asset_id = v_asset WHERE id = p_item;
  END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

-- As before. A picture the client sent takes the team's space, so the team can take it away as well.
CREATE OR REPLACE FUNCTION authz.drop_client_item(p_project uuid, p_item uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.require_page(p_project, false);
  DELETE FROM client_items WHERE id = p_item AND project_id = p_project AND (author_id IS NOT NULL OR kind = 'picture') AND answer IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

-- How every page of the workspace looks. An empty colour is the usual one.
CREATE FUNCTION authz.set_client_brand(p_tint text, p_logo text, p_file uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_old uuid; v_new uuid;
BEGIN
  IF authz.my_role() IS NULL OR authz.my_role() NOT IN ('owner', 'admin') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = v_workspace AND status = 'active') THEN RAISE EXCEPTION 'workspace_read_only' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO client_brands (workspace_id) VALUES (v_workspace) ON CONFLICT DO NOTHING;
  SELECT logo_id INTO v_old FROM client_brands WHERE workspace_id = v_workspace FOR UPDATE;
  v_new := v_old;
  IF p_logo = 'none' THEN v_new := NULL; END IF;
  IF p_logo = 'file' THEN
    v_new := gen_random_uuid();
    PERFORM authz.adopt_client_file(v_new, NULL, NULL, p_file);
  END IF;
  UPDATE client_brands SET tint = p_tint, logo_id = v_new WHERE workspace_id = v_workspace;
  IF v_old IS DISTINCT FROM v_new THEN DELETE FROM client_assets WHERE id = v_old; END IF;
  PERFORM authz.notify_workspace(v_workspace, 'projects');
END $$;

------------------------------------------------------------------ the client's side

CREATE OR REPLACE FUNCTION portal.client_page(p_person uuid, p_locator bytea) RETURNS TABLE (email text, page json)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c client_people%ROWTYPE;
BEGIN
  SELECT * INTO c FROM client_people WHERE id = p_person AND locator_digest = p_locator;
  IF c.id IS NULL THEN RETURN; END IF;
  IF NOT authz.client_may_enter(c.id) THEN RETURN QUERY SELECT c.email, NULL::json; RETURN; END IF;
  UPDATE client_people SET seen_at = now() WHERE id = c.id AND (seen_at IS NULL OR seen_at < now() - interval '5 minutes');
  RETURN QUERY SELECT c.email, json_build_object('workspace', w.name, 'client', p.label, 'welcome', g.welcome, 'tint', b.tint, 'logo', b.logo_id IS NOT NULL,
    'items', (SELECT coalesce(json_agg(json_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'body', i.body, 'url', i.url, 'dueOn', i.due_on, 'done', i.done_at IS NOT NULL, 'choices', i.choices, 'answer', i.answer, 'answeredAt', i.answered_at,
        'image', CASE WHEN a.id IS NOT NULL THEN json_build_object('id', a.id, 'width', a.width, 'height', a.height) END,
        'by', (SELECT x.email FROM client_people x WHERE x.id = coalesce(i.person_id, i.answered_by)), 'fromTeam', i.author_id IS NOT NULL, 'createdAt', i.created_at) ORDER BY i.created_at, i.id), '[]')
      FROM client_items i LEFT JOIN client_assets a ON a.id = i.asset_id WHERE i.project_id = c.project_id),
    'reviews', (SELECT coalesce(json_agg(json_build_object('version', r.version_id, 'title', r.title, 'ordinal', r.ordinal, 'state', r.state, 'sentAt', r.sent_at, 'expiresAt', r.expires_at)), '[]') FROM authz.client_reviews(c.id) r))
    FROM client_pages g JOIN projects p ON p.id = g.project_id JOIN workspaces w ON w.id = g.workspace_id LEFT JOIN client_brands b ON b.workspace_id = g.workspace_id WHERE g.project_id = c.project_id;
END $$;

-- What a client did, as one line in the channel, in the history without the words, and as at most one letter an hour. The
-- caller has checked who writes.
CREATE FUNCTION authz.tell_team(c client_people, p_action text, p_line text, p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g client_pages%ROWTYPE; v_seq bigint;
BEGIN
  SELECT * INTO g FROM client_pages WHERE project_id = c.project_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM workspaces w JOIN rooms r ON r.workspace_id = w.id WHERE w.id = g.workspace_id AND r.id = g.room_id AND w.status = 'active' AND r.archived_at IS NULL) THEN RAISE EXCEPTION 'workspace_unavailable' USING ERRCODE = 'TB409'; END IF;
  v_seq := authz.append_event(g.workspace_id, g.room_id, 'message.created', p_message, NULL);
  INSERT INTO messages (id, workspace_id, room_id, sender_id, kind, client_message_id, request_digest, body, created_seq, updated_seq)
    SELECT p_message, g.workspace_id, g.room_id, g.keeper_id, 'system', p_message, '\x00', p.label || ' ' || p_line, v_seq, v_seq FROM projects p WHERE p.id = c.project_id;
  INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id, detail)
    VALUES (gen_random_uuid(), c.workspace_id, 'reviewer', c.id, p_action, 'client', c.project_id::text, '{}');
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data)
    VALUES (gen_random_uuid(), c.workspace_id, 'notify', 'client.wrote', format('client.wrote:%s:%s', c.project_id, to_char(now(), 'YYYYMMDDHH24')), jsonb_build_object('projectId', c.project_id)) ON CONFLICT DO NOTHING;
  PERFORM authz.notify_workspace(g.workspace_id, 'projects');
END $$;

CREATE OR REPLACE FUNCTION portal.client_write(p_person uuid, p_locator bytea, p_item uuid, p_answers boolean, p_text text, p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c client_people%ROWTYPE; i client_items%ROWTYPE;
BEGIN
  SELECT * INTO c FROM client_people WHERE id = p_person AND locator_digest = p_locator;
  IF c.id IS NULL OR NOT authz.client_may_enter(c.id) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM 1 FROM client_pages WHERE project_id = c.project_id FOR UPDATE;
  SELECT * INTO i FROM client_items WHERE id = p_item;
  IF p_answers THEN
    IF i.id IS NULL OR i.project_id <> c.project_id OR i.kind <> 'question' THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
    IF i.answered_by = c.id AND i.answer = p_text THEN RETURN; END IF;
    IF i.answer IS NOT NULL OR cardinality(i.choices) > 0 AND p_text <> ALL (i.choices) THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
    UPDATE client_items SET answer = p_text, answered_by = c.id, answered_at = now() WHERE id = i.id;
    PERFORM authz.tell_team(c, 'client.answered', format('answered “%s”: %s', i.title, p_text), p_message);
  ELSE
    IF i.id IS NOT NULL THEN
      IF i.person_id = c.id AND i.body = p_text THEN RETURN; END IF;
      RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
    END IF;
    INSERT INTO client_items (id, workspace_id, project_id, kind, person_id, body) VALUES (p_item, c.workspace_id, c.project_id, 'message', c.id, p_text);
    PERFORM authz.tell_team(c, 'client.wrote', 'wrote on their page: ' || p_text, p_message);
  END IF;
END $$;

-- Takes the space before a byte arrives. False if this very upload is there already.
CREATE FUNCTION portal.client_upload(p_person uuid, p_locator bytea, p_asset uuid, p_name text, p_bytes bigint, p_object text, p_preview text, p_server_limit bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c client_people%ROWTYPE; a client_assets%ROWTYPE;
BEGIN
  SELECT * INTO c FROM client_people WHERE id = p_person AND locator_digest = p_locator;
  IF c.id IS NULL OR NOT authz.client_may_enter(c.id) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  SELECT * INTO a FROM client_assets WHERE id = p_asset;
  IF a.id IS NOT NULL AND a.person_id IS DISTINCT FROM c.id THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  IF a.ready THEN RETURN false; END IF;
  DELETE FROM client_assets WHERE id = a.id;
  IF (SELECT count(*) FROM client_items WHERE project_id = c.project_id AND kind = 'picture' AND person_id IS NOT NULL) >= 200 THEN RAISE EXCEPTION 'storage_limit' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO client_assets (id, workspace_id, project_id, person_id, name, object_key, preview_key, bytes) VALUES (p_asset, c.workspace_id, c.project_id, c.id, p_name, p_object, p_preview, p_bytes);
  PERFORM authz.check_storage(c.workspace_id, p_server_limit);
  RETURN true;
END $$;

CREATE FUNCTION portal.client_uploaded(p_person uuid, p_locator bytea, p_asset uuid, p_object text, p_name text, p_mime text, p_size bigint, p_preview_size bigint, p_width integer, p_height integer, p_digest bytea, p_server_limit bigint, p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c client_people%ROWTYPE;
BEGIN
  SELECT * INTO c FROM client_people WHERE id = p_person AND locator_digest = p_locator;
  IF c.id IS NULL OR NOT authz.client_may_enter(c.id) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM 1 FROM client_pages WHERE project_id = c.project_id FOR UPDATE;
  -- First, because the channel is always locked before the count of the space.
  PERFORM authz.tell_team(c, 'client.uploaded', format('added a picture to their page: “%s”', p_name), p_message);
  UPDATE client_assets SET ready = true, name = p_name, mime = p_mime, size = p_size, bytes = p_size + coalesce(p_preview_size, 0), width = p_width, height = p_height, digest = p_digest,
    preview_key = CASE WHEN p_preview_size IS NULL THEN NULL ELSE preview_key END WHERE id = p_asset AND person_id = c.id AND object_key = p_object AND NOT ready;
  IF NOT FOUND THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.check_storage(c.workspace_id, p_server_limit);
  INSERT INTO client_items (id, workspace_id, project_id, kind, person_id, title, asset_id) VALUES (p_asset, c.workspace_id, c.project_id, 'picture', c.id, p_name, p_asset);
END $$;

CREATE FUNCTION portal.client_upload_failed(p_person uuid, p_asset uuid, p_object text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DELETE FROM client_assets WHERE id = p_asset AND person_id = p_person AND object_key = p_object AND NOT ready $$;

-- A picture on this very page, or the logo if none is named.
CREATE FUNCTION portal.client_picture(p_person uuid, p_locator bytea, p_asset uuid) RETURNS TABLE (name text, mime text, size bigint, bytes bigint, digest bytea, object_key text, preview_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.name, a.mime, a.size, a.bytes, a.digest, a.object_key, a.preview_key FROM client_people c
  JOIN client_assets a ON a.workspace_id = c.workspace_id AND a.ready AND CASE WHEN p_asset IS NULL THEN a.id = (SELECT b.logo_id FROM client_brands b WHERE b.workspace_id = c.workspace_id)
    ELSE a.id = p_asset AND a.project_id = c.project_id AND EXISTS (SELECT 1 FROM client_items i WHERE i.asset_id = a.id) END
  WHERE c.id = p_person AND c.locator_digest = p_locator AND authz.client_may_enter(c.id)
$$;

REVOKE ALL ON FUNCTION authz.count_client_asset(), authz.drop_client_asset(), authz.adopt_client_file(uuid, uuid, uuid, uuid), authz.put_client_item(uuid, uuid, text, text, text, text, date, text[], uuid), authz.set_client_brand(text, text, uuid),
  authz.tell_team(client_people, text, text, uuid), portal.client_upload(uuid, bytea, uuid, text, bigint, text, text, bigint),
  portal.client_uploaded(uuid, bytea, uuid, text, text, text, bigint, bigint, integer, integer, bytea, bigint, uuid), portal.client_upload_failed(uuid, uuid, text), portal.client_picture(uuid, bytea, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.put_client_item(uuid, uuid, text, text, text, text, date, text[], uuid), authz.set_client_brand(text, text, uuid) TO app;
GRANT EXECUTE ON FUNCTION portal.client_upload(uuid, bytea, uuid, text, bigint, text, text, bigint), portal.client_uploaded(uuid, bytea, uuid, text, text, text, bigint, bigint, integer, integer, bytea, bigint, uuid),
  portal.client_upload_failed(uuid, uuid, text), portal.client_picture(uuid, bytea, uuid) TO review_portal;
