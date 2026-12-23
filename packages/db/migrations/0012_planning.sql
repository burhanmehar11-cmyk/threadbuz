-- Conversations of a few people, messages for later, reminders, and what a person keeps in order for themselves.

------------------------------------------------------------------ conversations of a few people

-- One conversation for each set of people, whoever starts it. A pair keeps the key it always had.
CREATE FUNCTION authz.open_group(p_room uuid, p_others uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_workspace uuid := authz.workspace_id();
  v_user uuid := authz.user_id();
  v_people uuid[] := ARRAY(SELECT DISTINCT x FROM unnest(p_others || v_user) AS x ORDER BY x);
  v_key text;
  v_id uuid;
BEGIN
  IF authz.my_role() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF cardinality(v_people) NOT BETWEEN 3 AND 9 THEN RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'TB400'; END IF;
  SELECT string_agg(x, ':' ORDER BY x) INTO v_key FROM (SELECT p::text AS x FROM unnest(v_people) AS p) AS t;
  SELECT id INTO v_id FROM rooms WHERE workspace_id = v_workspace AND kind = 'dm' AND dm_key = v_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  IF (SELECT count(*) FROM memberships WHERE workspace_id = v_workspace AND user_id = ANY (v_people) AND status = 'active') <> cardinality(v_people)
     OR NOT EXISTS (SELECT 1 FROM workspaces WHERE id = v_workspace AND status = 'active') THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404';
  END IF;
  INSERT INTO rooms (id, workspace_id, kind, dm_key, sharing_enabled, created_by) VALUES (p_room, v_workspace, 'dm', v_key, false, v_user)
    ON CONFLICT (workspace_id, dm_key) WHERE kind = 'dm' DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM rooms WHERE workspace_id = v_workspace AND kind = 'dm' AND dm_key = v_key;
    RETURN v_id;
  END IF;
  INSERT INTO room_members (workspace_id, room_id, user_id) SELECT v_workspace, v_id, p FROM unnest(v_people) AS p;
  PERFORM authz.append_event(v_workspace, v_id, 'room.created', v_id, v_user);
  PERFORM authz.notify_user(v_workspace, p, 'rooms') FROM unnest(v_people) AS p;
  RETURN v_id;
END $$;

------------------------------------------------------------------ a person's own things

-- Folders of the sidebar and searches to repeat. Small lists that are always read and written whole.
CREATE TABLE personal_lists (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  folders jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(folders) = 'array' AND pg_column_size(folders) < 65536),
  searches jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(searches) = 'array' AND pg_column_size(searches) < 65536),
  PRIMARY KEY (workspace_id, user_id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);

-- Text that was started and not sent, the same on every device of its author.
CREATE TABLE drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  room_id uuid NOT NULL,
  root_id uuid,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (user_id, room_id, root_id),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, room_id, root_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE
);
CREATE INDEX drafts_person ON drafts (workspace_id, user_id);
CREATE INDEX drafts_place ON drafts (workspace_id, room_id, root_id);

-- A message to send later, or a reminder of one. The row goes when it is done. The message it became has its id as the
-- sender's own number, so it can't exist twice.
CREATE TABLE scheduled (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  room_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('message', 'reminder')),
  root_id uuid,
  message_id uuid,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  mention_ids uuid[] NOT NULL DEFAULT '{}',
  mention_everyone boolean NOT NULL DEFAULT false,
  -- What the clock on the wall shows, and where. The moment follows from both, also when the clocks change in between.
  local_time timestamp NOT NULL,
  zone text NOT NULL CHECK (char_length(zone) <= 64),
  run_at timestamptz NOT NULL,
  problem text CHECK (problem IN ('no_access', 'archived', 'read_only', 'gone')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'message') = (body <> '')),
  CHECK ((kind = 'reminder') = (message_id IS NOT NULL)),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, room_id, root_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE
);
CREATE INDEX scheduled_person ON scheduled (workspace_id, user_id, run_at);
CREATE INDEX scheduled_message ON scheduled (workspace_id, room_id, message_id);
CREATE INDEX scheduled_root ON scheduled (workspace_id, room_id, root_id);

ALTER TABLE inbox DROP CONSTRAINT inbox_type_check;
ALTER TABLE inbox ADD CONSTRAINT inbox_type_check CHECK (type IN ('mention', 'reply', 'reaction', 'decision', 'reminder'));

ALTER TABLE personal_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduled ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_lists ON personal_lists FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL)
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL);
CREATE POLICY own_drafts ON drafts FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()));
-- What was written for a conversation stays with its author, even after they lost access to that conversation.
CREATE POLICY own_scheduled ON scheduled FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL);
CREATE POLICY drop_scheduled ON scheduled FOR DELETE TO app USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()));
CREATE POLICY plan_scheduled ON scheduled FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND ((kind = 'message' AND room_id IN (SELECT authz.postable_rooms())) OR (kind = 'reminder' AND room_id IN (SELECT authz.readable_rooms()))));
CREATE POLICY change_scheduled ON scheduled FOR UPDATE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL)
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()));
GRANT SELECT, INSERT, UPDATE ON personal_lists TO app;
GRANT SELECT, INSERT, UPDATE, DELETE ON drafts TO app;
GRANT SELECT, INSERT, DELETE ON scheduled TO app;
GRANT UPDATE (body, mention_ids, mention_everyone, local_time, zone, run_at, problem) ON scheduled TO app;

-- Sends what is due, as the person who planned it and only if they still could do it themselves at this moment. One
-- transaction: either the message exists and the plan is gone, or neither. Whoever is no longer here gets nothing.
CREATE FUNCTION authz.deliver_scheduled(p_id uuid, p_message uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s scheduled%ROWTYPE; v_seq bigint; v_problem text; v_kind text; v_people uuid[]; v_labels text[];
BEGIN
  SELECT * INTO s FROM scheduled WHERE id = p_id AND workspace_id = authz.workspace_id() FOR UPDATE;
  IF s.id IS NULL OR s.problem IS NOT NULL THEN RETURN 'gone'; END IF;
  IF s.run_at > now() THEN RETURN 'early'; END IF;
  PERFORM set_config('app.user_id', s.user_id::text, true);
  IF authz.my_role() IS NULL THEN
    DELETE FROM scheduled WHERE id = s.id;
    RETURN 'gone';
  END IF;

  IF s.kind = 'reminder' THEN
    IF s.room_id IN (SELECT authz.readable_rooms()) AND EXISTS (SELECT 1 FROM messages WHERE id = s.message_id AND deleted_at IS NULL) THEN
      -- Having read the conversation doesn't settle a reminder, so its position is beyond every message.
      INSERT INTO inbox (id, user_id, workspace_id, room_id, type, message_id, root_id, seq, actor_id)
        SELECT p_message, s.user_id, s.workspace_id, s.room_id, 'reminder', m.id, m.root_id, 9223372036854775807, NULL FROM messages m WHERE m.id = s.message_id;
      PERFORM authz.notify_user(s.workspace_id, s.user_id, 'activity');
    END IF;
    DELETE FROM scheduled WHERE id = s.id;
    PERFORM authz.notify_user(s.workspace_id, s.user_id, 'scheduled');
    RETURN 'done';
  END IF;

  SELECT kind INTO v_kind FROM rooms WHERE id = s.room_id FOR NO KEY UPDATE;
  IF (SELECT status FROM workspaces WHERE id = s.workspace_id) <> 'active' THEN v_problem := 'read_only';
  ELSIF s.room_id NOT IN (SELECT authz.joined_rooms()) THEN v_problem := 'no_access';
  ELSIF s.room_id NOT IN (SELECT authz.postable_rooms()) THEN v_problem := 'archived';
  ELSIF s.root_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM messages WHERE id = s.root_id AND deleted_at IS NULL) THEN v_problem := 'gone';
  ELSIF v_kind = 'dm' AND NOT EXISTS (SELECT 1 FROM room_members rm JOIN memberships m ON m.workspace_id = rm.workspace_id AND m.user_id = rm.user_id
    WHERE rm.room_id = s.room_id AND rm.user_id <> s.user_id AND m.status = 'active') THEN v_problem := 'no_access';
  END IF;
  IF v_problem IS NOT NULL THEN
    UPDATE scheduled SET problem = v_problem WHERE id = s.id;
    PERFORM authz.notify_user(s.workspace_id, s.user_id, 'scheduled');
    RETURN v_problem;
  END IF;

  v_seq := authz.append_event(s.workspace_id, s.room_id, 'message.created', p_message, s.user_id);
  INSERT INTO messages (id, workspace_id, room_id, sender_id, client_message_id, request_digest, root_id, body, created_seq, updated_seq)
    VALUES (p_message, s.workspace_id, s.room_id, s.user_id, s.id, '\x00', s.root_id, s.body, v_seq, v_seq);
  IF s.root_id IS NOT NULL THEN UPDATE messages SET reply_count = reply_count + 1, last_reply_at = now(), updated_seq = v_seq WHERE id = s.root_id; END IF;
  SELECT coalesce(array_agg(user_id), '{}'), coalesce(array_agg(display_name), '{}') INTO v_people, v_labels FROM memberships
    WHERE workspace_id = s.workspace_id AND user_id = ANY (s.mention_ids) AND status = 'active' AND position('@' || display_name IN s.body) > 0;
  PERFORM authz.tell_people(p_message, v_people, v_labels, s.mention_everyone AND v_kind <> 'dm' AND position('@channel' IN s.body) > 0);
  DELETE FROM scheduled WHERE id = s.id;
  PERFORM authz.notify_user(s.workspace_id, s.user_id, 'scheduled');
  RETURN 'done';
END $$;

REVOKE ALL ON FUNCTION authz.open_group(uuid, uuid[]), authz.deliver_scheduled(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.open_group(uuid, uuid[]) TO app;
GRANT EXECUTE ON FUNCTION authz.deliver_scheduled(uuid, uuid) TO worker;

-- Whoever leaves a workspace leaves nothing unfinished behind.
CREATE FUNCTION authz.forget_plans() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM drafts WHERE workspace_id = NEW.workspace_id AND user_id = NEW.user_id;
  DELETE FROM scheduled WHERE workspace_id = NEW.workspace_id AND user_id = NEW.user_id;
  DELETE FROM personal_lists WHERE workspace_id = NEW.workspace_id AND user_id = NEW.user_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION authz.forget_plans() FROM PUBLIC;
CREATE TRIGGER forget_plans AFTER UPDATE OF status ON memberships FOR EACH ROW WHEN (NEW.status = 'removed' AND OLD.status <> 'removed') EXECUTE FUNCTION authz.forget_plans();
