-- Calls inside a conversation, and spoken messages. Sound and pictures go from browser to browser. The server only
-- introduces them to each other, and records nothing of what is said.

ALTER TABLE workspaces ADD COLUMN calls_enabled boolean NOT NULL DEFAULT false;
GRANT UPDATE (calls_enabled) ON workspaces TO app;

CREATE TABLE calls (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  started_by uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  UNIQUE (workspace_id, room_id, id),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, started_by) REFERENCES memberships (workspace_id, user_id)
);
CREATE UNIQUE INDEX calls_running ON calls (room_id) WHERE ended_at IS NULL;
CREATE INDEX calls_starter ON calls (workspace_id, started_by);

-- One browser that takes part. Whoever comes back is somebody new here.
CREATE TABLE call_people (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  call_id uuid NOT NULL,
  user_id uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seen_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  audio boolean NOT NULL DEFAULT false,
  video boolean NOT NULL DEFAULT false,
  screen boolean NOT NULL DEFAULT false,
  FOREIGN KEY (workspace_id, room_id, call_id) REFERENCES calls (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id)
);
CREATE INDEX call_people_call ON call_people (workspace_id, room_id, call_id);
CREATE INDEX call_people_user ON call_people (workspace_id, user_id);

-- What two browsers need to find each other. Gone when the call is.
CREATE TABLE call_signals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  from_peer uuid NOT NULL REFERENCES call_people (id) ON DELETE CASCADE,
  to_peer uuid NOT NULL REFERENCES call_people (id) ON DELETE CASCADE,
  data text NOT NULL CHECK (char_length(data) BETWEEN 2 AND 65536),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX call_signals_to ON call_signals (to_peer, id);
CREATE INDEX call_signals_from ON call_signals (from_peer);
CREATE INDEX call_signals_workspace ON call_signals (workspace_id);

-- What went through a relay that costs money, by month. When it reaches the limit, no relay is offered any more.
CREATE TABLE call_traffic (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  month date NOT NULL,
  relayed bigint NOT NULL DEFAULT 0 CHECK (relayed >= 0),
  PRIMARY KEY (workspace_id, month)
);

ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_traffic ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_calls ON calls FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.joined_rooms()));
CREATE POLICY read_call_people ON call_people FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.joined_rooms()));
CREATE POLICY read_traffic ON call_traffic FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IS NOT NULL);
GRANT SELECT ON calls, call_people, call_traffic TO app;

-- Longer than two lost signs of life.
CREATE FUNCTION authz.is_there(p call_people) RETURNS boolean LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT p.left_at IS NULL AND p.seen_at > now() - interval '40 seconds'
$$;
CREATE FUNCTION authz.tell_call(p_workspace uuid, p_room uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT authz.notify_user(p_workspace, rm.user_id, 'calls') FROM room_members rm WHERE rm.room_id = p_room
$$;
-- Ends a call in which nobody is left.
CREATE FUNCTION authz.settle_call(p_call uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE call_people SET left_at = now() WHERE call_id = p_call AND left_at IS NULL AND seen_at <= now() - interval '40 seconds';
  DELETE FROM call_signals s USING call_people p WHERE p.call_id = p_call AND p.left_at IS NOT NULL AND p.id IN (s.from_peer, s.to_peer);
  UPDATE calls SET ended_at = now() WHERE id = p_call AND ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM call_people WHERE call_id = p_call AND left_at IS NULL);
END $$;

CREATE FUNCTION authz.join_call(p_call uuid, p_room uuid, p_peer uuid, p_most integer, p_audio boolean, p_video boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_user uuid := authz.user_id(); v_call uuid;
BEGIN
  IF p_room NOT IN (SELECT authz.postable_rooms()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF NOT (SELECT calls_enabled FROM workspaces WHERE id = v_workspace) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  PERFORM 1 FROM rooms WHERE id = p_room FOR NO KEY UPDATE;
  SELECT id INTO v_call FROM calls WHERE room_id = p_room AND ended_at IS NULL;
  IF v_call IS NOT NULL THEN
    -- Somebody who joins again from another window leaves the first one.
    UPDATE call_people SET left_at = now() WHERE call_id = v_call AND user_id = v_user AND left_at IS NULL;
    PERFORM authz.settle_call(v_call);
    IF (SELECT ended_at FROM calls WHERE id = v_call) IS NOT NULL THEN v_call := NULL; END IF;
  END IF;
  IF v_call IS NULL THEN
    INSERT INTO calls (id, workspace_id, room_id, started_by) VALUES (p_call, v_workspace, p_room, v_user);
    v_call := p_call;
  ELSIF (SELECT count(*) FROM call_people WHERE call_id = v_call AND left_at IS NULL) >= p_most THEN
    RAISE EXCEPTION 'call_full' USING ERRCODE = 'TB409';
  END IF;
  INSERT INTO call_people (id, workspace_id, room_id, call_id, user_id, audio, video) VALUES (p_peer, v_workspace, p_room, v_call, v_user, p_audio, p_video);
  PERFORM authz.tell_call(v_workspace, p_room);
  RETURN v_call;
END $$;

-- A sign of life. False when this browser is no longer part of the call, for whatever reason.
CREATE FUNCTION authz.keep_call(p_peer uuid, p_audio boolean, p_video boolean, p_screen boolean, p_relayed bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p call_people%ROWTYPE;
BEGIN
  SELECT * INTO p FROM call_people WHERE id = p_peer AND workspace_id = authz.workspace_id() AND user_id = authz.user_id() FOR UPDATE;
  IF p.id IS NULL OR NOT authz.is_there(p) OR p.room_id NOT IN (SELECT authz.postable_rooms()) OR NOT (SELECT calls_enabled FROM workspaces WHERE id = p.workspace_id) THEN RETURN false; END IF;
  UPDATE call_people SET seen_at = now(), audio = p_audio, video = p_video, screen = p_screen WHERE id = p.id;
  IF p_relayed > 0 THEN
    -- A browser reports this itself, so one report counts for no more than what fits through in its time.
    INSERT INTO call_traffic AS t (workspace_id, month, relayed) VALUES (p.workspace_id, date_trunc('month', now() AT TIME ZONE 'UTC')::date, least(p_relayed, 268435456))
      ON CONFLICT (workspace_id, month) DO UPDATE SET relayed = t.relayed + excluded.relayed;
  END IF;
  IF (p.audio, p.video, p.screen) IS DISTINCT FROM (p_audio, p_video, p_screen) THEN PERFORM authz.tell_call(p.workspace_id, p.room_id); END IF;
  RETURN true;
END $$;

CREATE FUNCTION authz.leave_call(p_peer uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p call_people%ROWTYPE;
BEGIN
  UPDATE call_people SET left_at = now() WHERE id = p_peer AND workspace_id = authz.workspace_id() AND user_id = authz.user_id() AND left_at IS NULL RETURNING * INTO p;
  IF p.id IS NULL THEN RETURN; END IF;
  PERFORM authz.settle_call(p.call_id);
  PERFORM authz.tell_call(p.workspace_id, p.room_id);
END $$;

-- Only between two browsers that are in the same call at this moment.
CREATE FUNCTION authz.send_signal(p_from uuid, p_to uuid, p_data text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_to uuid;
BEGIN
  SELECT b.user_id INTO v_to FROM call_people a JOIN call_people b ON b.call_id = a.call_id
    WHERE a.id = p_from AND b.id = p_to AND a.workspace_id = authz.workspace_id() AND a.user_id = authz.user_id() AND authz.is_there(a) AND authz.is_there(b) AND a.room_id IN (SELECT authz.joined_rooms());
  IF v_to IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  INSERT INTO call_signals (workspace_id, from_peer, to_peer, data) VALUES (authz.workspace_id(), p_from, p_to, p_data);
  PERFORM authz.notify_user(authz.workspace_id(), v_to, 'signal:' || p_to);
END $$;
CREATE FUNCTION authz.read_signals(p_peer uuid, p_after bigint) RETURNS TABLE (id bigint, from_peer uuid, data text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.from_peer, s.data FROM call_signals s JOIN call_people p ON p.id = s.to_peer
    WHERE s.to_peer = p_peer AND s.id > p_after AND p.workspace_id = authz.workspace_id() AND p.user_id = authz.user_id() AND authz.is_there(p) AND p.room_id IN (SELECT authz.joined_rooms())
    ORDER BY s.id LIMIT 100
$$;

-- Whoever loses the conversation loses the call in it. The others hang up on them as soon as they hear of it.
CREATE FUNCTION authz.drop_caller() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_call uuid; v_room uuid;
BEGIN
  FOR v_call, v_room IN UPDATE call_people SET left_at = now() WHERE workspace_id = OLD.workspace_id AND user_id = OLD.user_id AND left_at IS NULL
    AND (TG_TABLE_NAME = 'memberships' OR room_id = (to_jsonb(OLD)->>'room_id')::uuid) RETURNING call_id, room_id LOOP
    PERFORM authz.settle_call(v_call);
    PERFORM authz.tell_call(OLD.workspace_id, v_room);
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER drop_caller AFTER DELETE ON room_members FOR EACH ROW EXECUTE FUNCTION authz.drop_caller();
CREATE TRIGGER drop_caller AFTER UPDATE OF status ON memberships FOR EACH ROW WHEN (NEW.status <> 'active') EXECUTE FUNCTION authz.drop_caller();

CREATE FUNCTION authz.tidy_calls() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.settle_call(id) FROM calls WHERE ended_at IS NULL;
  DELETE FROM calls WHERE ended_at < now() - interval '30 days';
END $$;

REVOKE ALL ON FUNCTION authz.is_there(call_people), authz.tell_call(uuid, uuid), authz.settle_call(uuid), authz.join_call(uuid, uuid, uuid, integer, boolean, boolean),
  authz.keep_call(uuid, boolean, boolean, boolean, bigint), authz.leave_call(uuid), authz.send_signal(uuid, uuid, text), authz.read_signals(uuid, bigint), authz.drop_caller(), authz.tidy_calls() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.is_there(call_people), authz.join_call(uuid, uuid, uuid, integer, boolean, boolean), authz.keep_call(uuid, boolean, boolean, boolean, bigint),
  authz.leave_call(uuid), authz.send_signal(uuid, uuid, text), authz.read_signals(uuid, bigint) TO app;
GRANT EXECUTE ON FUNCTION authz.tidy_calls() TO worker;

------------------------------------------------------------------ spoken messages

-- Sound has no width and no height.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'files'::regclass AND contype = 'c' AND (pg_get_constraintdef(oid) LIKE '%image/webp%' OR pg_get_constraintdef(oid) LIKE '%source_digest)%') LOOP
    EXECUTE format('ALTER TABLE files DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE files ADD CONSTRAINT files_mime_check CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mp4'));
ALTER TABLE files ADD CONSTRAINT files_ready_check CHECK (state = 'reserved' OR ((mime, size, digest, source_digest) IS NOT NULL AND (mime LIKE 'audio/%' OR (width, height) IS NOT NULL)));
