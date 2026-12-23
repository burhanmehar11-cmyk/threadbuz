-- Apps that a workspace installs for itself, and small workflows. Both write as what they are, never as a person.

CREATE TABLE apps (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('app', 'workflow')),
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 60),
  -- write: post messages. read: be sent new messages. command: be called with a word after a slash.
  scopes text[] NOT NULL DEFAULT '{}' CHECK (scopes <@ ARRAY['write', 'read', 'command']),
  command text CHECK (command ~ '^[a-z][a-z0-9-]{1,30}$'),
  hint text NOT NULL DEFAULT '' CHECK (char_length(hint) <= 100),
  url text CHECK (char_length(url) <= 500),
  -- Proof of the app towards us, as a digest. Our proof towards the app, encrypted, because signing needs it.
  token_digest bytea UNIQUE,
  secret bytea,
  old_secret bytea,
  old_until timestamptz,
  -- What starts a workflow, and what it does then.
  trigger jsonb,
  steps jsonb,
  state text NOT NULL DEFAULT 'on' CHECK (state IN ('on', 'off')),
  -- Deliveries in a row that did not arrive. The app is switched off when there are too many.
  failures integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES memberships (workspace_id, user_id),
  CHECK (kind = 'app' AND trigger IS NULL AND steps IS NULL OR kind = 'workflow' AND trigger IS NOT NULL AND jsonb_array_length(steps) BETWEEN 1 AND 5 AND scopes = '{}' AND url IS NULL),
  CHECK ((command IS NOT NULL) = ('command' = ANY (scopes))),
  CHECK (NOT scopes && ARRAY['read', 'command'] OR url IS NOT NULL)
);
CREATE INDEX apps_creator ON apps (workspace_id, created_by);
CREATE UNIQUE INDEX apps_command ON apps (workspace_id, command) WHERE command IS NOT NULL;

-- Where it was let in.
CREATE TABLE app_rooms (
  workspace_id uuid NOT NULL,
  app_id uuid NOT NULL,
  room_id uuid NOT NULL,
  PRIMARY KEY (app_id, room_id),
  FOREIGN KEY (workspace_id, app_id) REFERENCES apps (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX app_rooms_app ON app_rooms (workspace_id, app_id);
CREATE INDEX app_rooms_room ON app_rooms (workspace_id, room_id);

-- The database wants a person behind every message: whoever installed the app. People see the name of the app.
CREATE TABLE app_messages (
  message_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  app_id uuid,
  name text NOT NULL,
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, app_id) REFERENCES apps (workspace_id, id) ON DELETE SET NULL (app_id)
);
CREATE INDEX app_messages_message ON app_messages (workspace_id, room_id, message_id);
CREATE INDEX app_messages_app ON app_messages (workspace_id, app_id);

-- What was sent where and how it ended. Never what was in it.
CREATE TABLE app_deliveries (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  app_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('message', 'command', 'test', 'run')),
  room_id uuid,
  message_id uuid,
  user_id uuid,
  state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'done', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  status integer,
  problem text CHECK (char_length(problem) <= 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY (workspace_id, app_id) REFERENCES apps (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX app_deliveries_app ON app_deliveries (workspace_id, app_id, created_at DESC);

ALTER TABLE apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY manage_apps ON apps FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
-- Nobody opens a conversation to an app that they cannot read themselves, and direct messages stay closed to all of them.
CREATE POLICY see_app_rooms ON app_rooms FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
CREATE POLICY open_room ON app_rooms FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin')
    AND room_id IN (SELECT r.id FROM rooms r WHERE r.kind <> 'dm' AND r.id IN (SELECT authz.readable_rooms())));
CREATE POLICY close_room ON app_rooms FOR DELETE TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
CREATE POLICY read_app_messages ON app_messages FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY read_deliveries ON app_deliveries FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
CREATE POLICY note_delivery ON app_deliveries FOR INSERT TO app WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
GRANT SELECT, INSERT, DELETE ON apps, app_rooms TO app;
GRANT UPDATE (name, scopes, command, hint, url, token_digest, secret, old_secret, old_until, trigger, steps, state, failures) ON apps TO app;
GRANT SELECT ON app_messages, app_deliveries TO app;
GRANT INSERT ON app_deliveries TO app;

------------------------------------------------------------------ writing

-- Posts once for each key, however often it is asked. Returns nothing where the app may not write.
CREATE FUNCTION authz.app_post(p_app apps, p_room uuid, p_text text, p_key uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_seq bigint; v_id uuid;
BEGIN
  IF p_app.state <> 'on' OR char_length(btrim(p_text)) NOT BETWEEN 1 AND 10000 OR NOT EXISTS (SELECT 1 FROM app_rooms WHERE app_id = p_app.id AND room_id = p_room) THEN RETURN NULL; END IF;
  PERFORM 1 FROM rooms r JOIN workspaces w ON w.id = r.workspace_id AND w.status = 'active'
    WHERE r.id = p_room AND r.workspace_id = p_app.workspace_id AND r.archived_at IS NULL AND r.kind <> 'dm' FOR NO KEY UPDATE OF r;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO v_id FROM messages WHERE workspace_id = p_app.workspace_id AND room_id = p_room AND sender_id = p_app.created_by AND client_message_id = p_key;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  v_id := gen_random_uuid();
  v_seq := authz.append_event(p_app.workspace_id, p_room, 'message.created', v_id, p_app.created_by);
  INSERT INTO messages (id, workspace_id, room_id, sender_id, client_message_id, request_digest, body, created_seq, updated_seq)
    VALUES (v_id, p_app.workspace_id, p_room, p_app.created_by, p_key, '\x00', btrim(p_text), v_seq, v_seq);
  INSERT INTO app_messages (message_id, workspace_id, room_id, app_id, name) VALUES (v_id, p_app.workspace_id, p_room, p_app.id, p_app.name);
  RETURN v_id;
END $$;

-- What an app sends us. Whoever holds the token is the app. The answers do not tell why a room is closed to it.
CREATE FUNCTION authz.hook_post(p_digest bytea, p_room uuid, p_text text, p_key uuid) RETURNS TABLE (message_id uuid, problem text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a apps%ROWTYPE; v_room uuid := p_room; v_id uuid;
BEGIN
  SELECT * INTO a FROM apps WHERE token_digest = p_digest;
  IF a.id IS NULL OR a.state <> 'on' THEN RETURN QUERY SELECT NULL::uuid, 'unauthenticated'; RETURN; END IF;
  IF NOT 'write' = ANY (a.scopes) THEN RETURN QUERY SELECT NULL::uuid, 'forbidden'; RETURN; END IF;
  IF v_room IS NULL THEN SELECT min(room_id::text)::uuid INTO v_room FROM app_rooms WHERE app_id = a.id HAVING count(*) = 1; END IF;
  v_id := authz.app_post(a, v_room, p_text, p_key);
  RETURN QUERY SELECT v_id, CASE WHEN v_id IS NULL THEN 'not_found' END;
END $$;

-- An app's words can be taken away, but nobody can change them.
CREATE OR REPLACE FUNCTION authz.guard_imported() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.body <> '' AND (EXISTS (SELECT 1 FROM imported_messages WHERE message_id = NEW.id) OR EXISTS (SELECT 1 FROM app_messages WHERE message_id = NEW.id)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
  RETURN NEW;
END $$;

------------------------------------------------------------------ hearing

CREATE FUNCTION authz.queue_delivery(p_workspace uuid, p_app uuid, p_event text, p_room uuid, p_message uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO app_deliveries (id, workspace_id, app_id, event, room_id, message_id, user_id) VALUES (v_id, p_workspace, p_app, p_event, p_room, p_message, p_user);
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data, max_attempts)
    VALUES (gen_random_uuid(), p_workspace, 'notify', 'app.deliver', 'app:' || v_id, jsonb_build_object('id', v_id), 6);
END $$;

-- At the end of the transaction, when it is known who wrote: only what people write counts, so apps never answer each
-- other for ever.
CREATE FUNCTION authz.app_hears_message() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a apps%ROWTYPE;
BEGIN
  IF NEW.kind <> 'user' OR NOT EXISTS (SELECT 1 FROM app_rooms WHERE workspace_id = NEW.workspace_id AND room_id = NEW.room_id)
     OR EXISTS (SELECT 1 FROM app_messages WHERE message_id = NEW.id) OR EXISTS (SELECT 1 FROM imported_messages WHERE message_id = NEW.id) THEN RETURN NULL; END IF;
  FOR a IN SELECT x.* FROM apps x JOIN app_rooms ar ON ar.app_id = x.id WHERE ar.workspace_id = NEW.workspace_id AND ar.room_id = NEW.room_id AND x.state = 'on' LOOP
    IF 'read' = ANY (a.scopes) THEN PERFORM authz.queue_delivery(NEW.workspace_id, a.id, 'message', NEW.room_id, NEW.id, NEW.sender_id);
    ELSIF a.kind = 'workflow' AND NEW.root_id IS NULL AND a.trigger->>'on' = 'message' AND position(lower(a.trigger->>'contains') IN lower(NEW.body)) > 0 THEN
      PERFORM authz.queue_delivery(NEW.workspace_id, a.id, 'run', NEW.room_id, NEW.id, NEW.sender_id);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER app_hears_message AFTER INSERT ON messages DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION authz.app_hears_message();

CREATE FUNCTION authz.app_sees_newcomer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.queue_delivery(NEW.workspace_id, a.id, 'run', NEW.room_id, NULL, NEW.user_id) FROM apps a JOIN app_rooms ar ON ar.app_id = a.id
    WHERE ar.workspace_id = NEW.workspace_id AND ar.room_id = NEW.room_id AND a.state = 'on' AND a.kind = 'workflow' AND a.trigger->>'on' = 'joined';
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER app_sees_newcomer AFTER INSERT ON room_members DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION authz.app_sees_newcomer();

-- Somebody typed a command. The words after it travel in the job, encrypted, and are gone when it ends.
CREATE FUNCTION authz.call_command(p_room uuid, p_command text, p_delivery uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a apps%ROWTYPE;
BEGIN
  IF p_room NOT IN (SELECT authz.postable_rooms()) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  SELECT x.* INTO a FROM apps x JOIN app_rooms ar ON ar.app_id = x.id WHERE x.workspace_id = authz.workspace_id() AND ar.room_id = p_room AND x.command = p_command AND x.state = 'on';
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  INSERT INTO app_deliveries (id, workspace_id, app_id, event, room_id, user_id) VALUES (p_delivery, a.workspace_id, a.id, 'command', p_room, authz.user_id());
  RETURN a.name;
END $$;

-- For everyone in a conversation: which apps are in here, and what they can do.
CREATE FUNCTION authz.room_apps(p_room uuid) RETURNS TABLE (id uuid, name text, kind text, reads boolean, writes boolean, command text, hint text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.name, a.kind, 'read' = ANY (a.scopes), a.kind = 'workflow' OR 'write' = ANY (a.scopes), a.command, a.hint FROM apps a JOIN app_rooms ar ON ar.app_id = a.id
  WHERE ar.workspace_id = authz.workspace_id() AND ar.room_id = p_room AND p_room IN (SELECT authz.readable_rooms()) AND a.state = 'on' ORDER BY lower(a.name), a.id
$$;

------------------------------------------------------------------ the worker's part

-- Read right before sending: the app may have been switched off and the message deleted while the job waited.
CREATE FUNCTION authz.delivery(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object('appId', a.id, 'event', d.event, 'url', a.url, 'name', a.name, 'command', a.command,
    'secret', encode(a.secret, 'base64'), 'oldSecret', CASE WHEN a.old_until > now() THEN encode(a.old_secret, 'base64') END,
    'open', d.state = 'waiting' AND w.status = 'active' AND (a.state = 'on' OR d.event = 'test')
      AND (d.room_id IS NULL OR EXISTS (SELECT 1 FROM app_rooms ar JOIN rooms r ON r.id = ar.room_id WHERE ar.app_id = a.id AND ar.room_id = d.room_id AND r.archived_at IS NULL))
      AND CASE d.event WHEN 'message' THEN 'read' = ANY (a.scopes) AND m.id IS NOT NULL WHEN 'command' THEN 'command' = ANY (a.scopes) ELSE true END,
    'room', (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM rooms r WHERE r.id = d.room_id),
    'user', (SELECT jsonb_build_object('id', s.user_id, 'name', s.display_name) FROM memberships s WHERE s.workspace_id = d.workspace_id AND s.user_id = d.user_id),
    'message', CASE WHEN m.id IS NOT NULL THEN jsonb_build_object('id', m.id, 'text', m.body, 'threadOf', m.root_id, 'createdAt', m.created_at) END)
  FROM app_deliveries d JOIN apps a ON a.id = d.app_id JOIN workspaces w ON w.id = d.workspace_id
  LEFT JOIN messages m ON m.id = d.message_id AND m.deleted_at IS NULL
  WHERE d.id = p_id AND d.workspace_id = authz.workspace_id()
$$;

CREATE FUNCTION authz.note_delivery(p_id uuid, p_state text, p_attempts integer, p_status integer, p_problem text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_app uuid; v_failures integer;
BEGIN
  UPDATE app_deliveries SET state = p_state, attempts = p_attempts, status = p_status, problem = p_problem, finished_at = CASE WHEN p_state <> 'waiting' THEN now() END
    WHERE id = p_id AND workspace_id = authz.workspace_id() RETURNING app_id INTO v_app;
  IF p_state = 'done' THEN UPDATE apps SET failures = 0 WHERE id = v_app AND failures > 0;
  ELSIF p_state = 'failed' THEN
    UPDATE apps SET failures = failures + 1, state = CASE WHEN failures >= 19 THEN 'off' ELSE state END WHERE id = v_app RETURNING failures INTO v_failures;
    IF v_failures = 20 THEN INSERT INTO audit_events (id, workspace_id, actor_kind, action, resource_type, resource_id) VALUES (gen_random_uuid(), authz.workspace_id(), 'system', 'app.stopped', 'app', v_app); END IF;
  END IF;
END $$;

-- The answer to a command, in the conversation where it was asked.
CREATE FUNCTION authz.answer_command(p_delivery uuid, p_text text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a apps%ROWTYPE; d app_deliveries%ROWTYPE;
BEGIN
  SELECT * INTO d FROM app_deliveries WHERE id = p_delivery AND workspace_id = authz.workspace_id() AND event = 'command';
  SELECT * INTO a FROM apps WHERE id = d.app_id;
  IF a.id IS NULL OR NOT 'command' = ANY (a.scopes) THEN RETURN NULL; END IF;
  RETURN authz.app_post(a, d.room_id, p_text, p_delivery);
END $$;

-- All steps or none, and never twice: the delivery is locked, and noted as done in the same transaction.
CREATE FUNCTION authz.run_workflow(p_delivery uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a apps%ROWTYPE; d app_deliveries%ROWTYPE; v_step jsonb; v_text text; v_name text;
BEGIN
  SELECT * INTO d FROM app_deliveries WHERE id = p_delivery AND workspace_id = authz.workspace_id() AND event = 'run' FOR UPDATE;
  SELECT * INTO a FROM apps WHERE id = d.app_id;
  IF d.state IS DISTINCT FROM 'waiting' OR a.state <> 'on' OR NOT EXISTS (SELECT 1 FROM app_rooms ar JOIN rooms r ON r.id = ar.room_id JOIN workspaces w ON w.id = r.workspace_id
    WHERE ar.app_id = a.id AND ar.room_id = d.room_id AND r.archived_at IS NULL AND w.status = 'active') THEN RETURN 'closed'; END IF;
  SELECT display_name INTO v_name FROM memberships WHERE workspace_id = d.workspace_id AND user_id = d.user_id AND status = 'active';
  FOR v_step IN SELECT * FROM jsonb_array_elements(a.steps) LOOP
    v_text := replace(v_step->>'text', '{name}', coalesce(v_name, 'somebody'));
    IF v_step->>'do' = 'post' THEN PERFORM authz.app_post(a, d.room_id, v_text, gen_random_uuid());
    ELSE INSERT INTO tasks (id, workspace_id, room_id, title, message_id, created_by)
      VALUES (gen_random_uuid(), d.workspace_id, d.room_id, left(v_text, 500), (SELECT id FROM messages WHERE id = d.message_id AND deleted_at IS NULL), a.created_by);
      PERFORM authz.notify_user(d.workspace_id, rm.user_id, 'content:' || d.room_id) FROM room_members rm WHERE rm.room_id = d.room_id;
    END IF;
  END LOOP;
  RETURN 'done';
END $$;

-- The list of deliveries is kept for a month.
CREATE FUNCTION authz.expire_deliveries() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM app_deliveries WHERE created_at < now() - interval '30 days';
  UPDATE apps SET old_secret = NULL, old_until = NULL WHERE old_until <= now();
$$;

REVOKE ALL ON FUNCTION authz.app_post(apps, uuid, text, uuid), authz.hook_post(bytea, uuid, text, uuid), authz.queue_delivery(uuid, uuid, text, uuid, uuid, uuid), authz.app_hears_message(), authz.app_sees_newcomer(),
  authz.call_command(uuid, text, uuid), authz.room_apps(uuid), authz.delivery(uuid), authz.note_delivery(uuid, text, integer, integer, text), authz.answer_command(uuid, text), authz.run_workflow(uuid), authz.expire_deliveries() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.hook_post(bytea, uuid, text, uuid), authz.call_command(uuid, text, uuid), authz.room_apps(uuid) TO app;
GRANT EXECUTE ON FUNCTION authz.delivery(uuid), authz.note_delivery(uuid, text, integer, integer, text), authz.answer_command(uuid, text), authz.run_workflow(uuid), authz.expire_deliveries() TO worker;
