-- Bringing conversations along from another chat, and closing an account.

------------------------------------------------------------------ imports

CREATE TABLE imports (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'done', 'undone')),
  added integer NOT NULL DEFAULT 0,
  duplicates integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX imports_workspace ON imports (workspace_id, created_at);
-- Which channel stands for which one of the export, so a second import continues in the same place.
CREATE TABLE import_rooms (
  workspace_id uuid NOT NULL,
  source_key text NOT NULL CHECK (char_length(source_key) BETWEEN 1 AND 100),
  room_id uuid NOT NULL,
  import_id uuid NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, source_key),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX import_rooms_room ON import_rooms (workspace_id, room_id);
CREATE INDEX import_rooms_import ON import_rooms (import_id);
-- Such a message belongs to whoever imported it. The name from the file stands beside it and is never an account, so a
-- file can't put words into a colleague's mouth.
CREATE TABLE imported_messages (
  message_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  import_id uuid NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
  source_key text NOT NULL CHECK (char_length(source_key) BETWEEN 1 AND 100),
  author text NOT NULL CHECK (char_length(author) BETWEEN 1 AND 80),
  UNIQUE (room_id, source_key),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE
);
CREATE INDEX imported_messages_message ON imported_messages (workspace_id, room_id, message_id);
CREATE INDEX imported_messages_import ON imported_messages (import_id);
ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE imported_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY owner_reads ON imports FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) = 'owner');
CREATE POLICY read_origin ON imported_messages FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
GRANT SELECT ON imports, imported_messages TO app;

CREATE FUNCTION authz.running_import(p_import uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF authz.my_role() IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = authz.workspace_id() AND status = 'active') THEN RAISE EXCEPTION 'workspace_read_only' USING ERRCODE = 'TB409'; END IF;
  IF p_import IS NOT NULL THEN
    PERFORM 1 FROM imports WHERE id = p_import AND workspace_id = authz.workspace_id() AND state = 'running' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  END IF;
END $$;
CREATE FUNCTION authz.start_import(p_import uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.running_import(NULL);
  INSERT INTO imports (id, workspace_id, created_by) VALUES (p_import, authz.workspace_id(), authz.user_id());
END $$;

-- The channel an earlier import made, or a new public one. Its name gets a number if it is taken.
CREATE FUNCTION authz.import_room(p_import uuid, p_source text, p_room uuid, p_name text, p_topic text, p_members uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_room uuid; v_name text := p_name; v_try integer := 1;
BEGIN
  PERFORM authz.running_import(p_import);
  SELECT room_id INTO v_room FROM import_rooms WHERE workspace_id = v_workspace AND source_key = p_source;
  IF v_room IS NOT NULL THEN RETURN v_room; END IF;
  WHILE EXISTS (SELECT 1 FROM rooms WHERE workspace_id = v_workspace AND kind = 'public' AND name = v_name) LOOP
    v_try := v_try + 1;
    v_name := left(p_name, 75) || '-' || v_try;
  END LOOP;
  PERFORM authz.create_room(p_room, 'public', v_name, p_topic, p_members);
  INSERT INTO import_rooms VALUES (v_workspace, p_source, p_room, p_import);
  RETURN p_room;
END $$;

-- Up to a few hundred messages, oldest first. Nobody is notified and nothing counts as unread.
CREATE FUNCTION authz.import_messages(p_import uuid, p_room uuid, p_items jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_user uuid := authz.user_id(); v_item jsonb; v_seq bigint; v_root uuid; v_id uuid; v_added integer := 0;
BEGIN
  PERFORM authz.running_import(p_import);
  IF NOT EXISTS (SELECT 1 FROM import_rooms WHERE workspace_id = v_workspace AND room_id = p_room) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  SELECT head_seq INTO v_seq FROM rooms WHERE id = p_room FOR UPDATE;
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM imported_messages WHERE room_id = p_room AND source_key = v_item->>'key');
    v_root := NULL;
    IF v_item->>'thread' IS NOT NULL THEN
      SELECT i.message_id INTO v_root FROM imported_messages i JOIN messages m ON m.id = i.message_id WHERE i.room_id = p_room AND i.source_key = v_item->>'thread' AND m.root_id IS NULL AND m.deleted_at IS NULL;
    END IF;
    v_id := gen_random_uuid();
    v_seq := v_seq + 1;
    INSERT INTO messages (id, workspace_id, room_id, sender_id, client_message_id, request_digest, root_id, body, created_seq, updated_seq, created_at)
      VALUES (v_id, v_workspace, p_room, v_user, v_id, '\x00', v_root, v_item->>'text', v_seq, v_seq, least((v_item->>'at')::timestamptz, now()));
    INSERT INTO imported_messages VALUES (v_id, v_workspace, p_room, p_import, v_item->>'key', v_item->>'author');
    IF v_root IS NOT NULL THEN UPDATE messages SET reply_count = reply_count + 1, last_reply_at = greatest(last_reply_at, least((v_item->>'at')::timestamptz, now())) WHERE id = v_root; END IF;
    v_added := v_added + 1;
  END LOOP;
  UPDATE rooms SET head_seq = v_seq WHERE id = p_room;
  UPDATE room_members SET last_read_seq = v_seq WHERE room_id = p_room;
  UPDATE imports SET added = added + v_added, duplicates = duplicates + jsonb_array_length(p_items) - v_added WHERE id = p_import;
  RETURN v_added;
END $$;
CREATE FUNCTION authz.finish_import(p_import uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.running_import(p_import);
  UPDATE imports SET state = 'done', finished_at = now() WHERE id = p_import;
  PERFORM authz.notify_user(authz.workspace_id(), m.user_id, 'rooms') FROM memberships m WHERE m.workspace_id = authz.workspace_id() AND m.status = 'active';
END $$;

-- Takes an import back, finished or not. What people wrote since is kept, together with the messages they answered.
CREATE FUNCTION authz.undo_import(p_import uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_kept integer;
BEGIN
  PERFORM authz.running_import(NULL);
  PERFORM 1 FROM imports WHERE id = p_import AND workspace_id = v_workspace AND state <> 'undone' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM 1 FROM rooms WHERE id IN (SELECT room_id FROM imported_messages WHERE import_id = p_import UNION SELECT room_id FROM import_rooms WHERE import_id = p_import) ORDER BY id FOR UPDATE;
  CREATE TEMP TABLE going ON COMMIT DROP AS SELECT i.message_id AS id, m.root_id FROM imported_messages i JOIN messages m ON m.id = i.message_id WHERE i.import_id = p_import
    AND NOT EXISTS (SELECT 1 FROM messages x LEFT JOIN imported_messages y ON y.message_id = x.id WHERE x.root_id = m.id
      AND (y.import_id IS DISTINCT FROM p_import OR EXISTS (SELECT 1 FROM deliverables d WHERE d.message_id = x.id)))
    AND NOT EXISTS (SELECT 1 FROM deliverables d WHERE d.message_id = m.id);
  DELETE FROM messages WHERE id IN (SELECT id FROM going);
  UPDATE messages m SET reply_count = (SELECT count(*) FROM messages x WHERE x.root_id = m.id AND x.deleted_at IS NULL AND x.kind = 'user') WHERE m.id IN (SELECT root_id FROM going WHERE root_id IS NOT NULL);
  DELETE FROM rooms r WHERE r.id IN (SELECT room_id FROM import_rooms WHERE import_id = p_import) AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.room_id = r.id);
  SELECT count(*) INTO v_kept FROM imported_messages WHERE import_id = p_import;
  UPDATE imports SET state = 'undone', finished_at = now() WHERE id = p_import;
  PERFORM authz.notify_user(v_workspace, m.user_id, 'rooms') FROM memberships m WHERE m.workspace_id = v_workspace AND m.status = 'active';
  RETURN v_kept;
END $$;

-- The words of an imported message stay as they came.
CREATE FUNCTION authz.guard_imported() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.body <> '' AND EXISTS (SELECT 1 FROM imported_messages WHERE message_id = NEW.id) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_imported BEFORE UPDATE OF body ON messages FOR EACH ROW WHEN (NEW.body IS DISTINCT FROM OLD.body) EXECUTE FUNCTION authz.guard_imported();

------------------------------------------------------------------ closing an account

-- Leaves every workspace, forgets who it was and ends every session. Messages stay with their conversations, without a name.
CREATE FUNCTION authz.close_account() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_user uuid := authz.user_id(); r record; v_email text;
BEGIN
  SELECT lower(email) INTO v_email FROM auth."user" WHERE id = v_user FOR UPDATE;
  IF v_email IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  FOR r IN SELECT m.workspace_id, w.status FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = v_user AND m.status = 'active' ORDER BY m.workspace_id LOOP
    PERFORM set_config('app.workspace_id', r.workspace_id::text, true);
    IF r.status IN ('active', 'read_only') THEN PERFORM authz.change_member(v_user, NULL, 'removed', NULL);
    -- Nobody can get in at the moment, so there is nothing to tell anybody.
    ELSE UPDATE memberships SET status = 'removed', removed_at = now() WHERE workspace_id = r.workspace_id AND user_id = v_user; END IF;
  END LOOP;
  PERFORM set_config('app.workspace_id', '', true);
  UPDATE memberships SET status = 'removed', display_name = 'Former member', title = '', status_emoji = NULL, status_text = NULL, status_until = NULL, time_zone = NULL WHERE user_id = v_user;
  DELETE FROM avatars WHERE user_id = v_user;
  DELETE FROM invites WHERE lower(email) = v_email;
  DELETE FROM saved_messages WHERE user_id = v_user;
  DELETE FROM inbox WHERE user_id = v_user;
  DELETE FROM auth."twoFactor" WHERE "userId" = v_user;
  DELETE FROM auth.account WHERE "userId" = v_user;
  UPDATE auth."user" SET email = 'closed-' || v_user || '@closed.invalid', name = 'Former member', "emailVerified" = false, image = NULL, "twoFactorEnabled" = false WHERE id = v_user;
  DELETE FROM auth.session WHERE "userId" = v_user;
END $$;

REVOKE ALL ON FUNCTION authz.running_import(uuid), authz.start_import(uuid), authz.import_room(uuid, text, uuid, text, text, uuid[]), authz.import_messages(uuid, uuid, jsonb),
  authz.finish_import(uuid), authz.undo_import(uuid), authz.guard_imported(), authz.close_account() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.start_import(uuid), authz.import_room(uuid, text, uuid, text, text, uuid[]), authz.import_messages(uuid, uuid, jsonb), authz.finish_import(uuid),
  authz.undo_import(uuid), authz.close_account() TO app;
