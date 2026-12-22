-- State that several server instances share. Nothing here is worth keeping after a crash, so the
-- tables are unlogged. No role reads them directly: only the functions below do.

------------------------------------------------------------------ rate counters

CREATE UNLOGGED TABLE rate_counters (
  key text PRIMARY KEY CHECK (char_length(key) <= 200),
  count integer NOT NULL,
  resets_at timestamptz NOT NULL
);
CREATE INDEX rate_counters_expiry ON rate_counters (resets_at);
ALTER TABLE rate_counters ENABLE ROW LEVEL SECURITY;

-- Counts one attempt. Returns 0 when it is allowed, otherwise the seconds to wait.
CREATE FUNCTION authz.take(p_key text, p_max integer, p_window_seconds integer) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO rate_counters AS r (key, count, resets_at)
  VALUES (p_key, 1, now() + make_interval(secs => p_window_seconds))
  ON CONFLICT (key) DO UPDATE SET
    count = CASE WHEN r.resets_at <= now() THEN 1 ELSE least(r.count, 1000000) + 1 END,
    resets_at = CASE WHEN r.resets_at <= now() THEN excluded.resets_at ELSE r.resets_at END
  RETURNING CASE WHEN count > p_max THEN greatest(1, ceil(extract(epoch FROM resets_at - now())))::integer ELSE 0 END
$$;

------------------------------------------------------------------ presence
-- One row per person, workspace and server instance while a tab is connected. A crashed instance
-- stops extending its rows and they expire.

CREATE UNLOGGED TABLE presence (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  instance_id uuid NOT NULL,
  active boolean NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, user_id, instance_id)
);
CREATE INDEX presence_by_instance ON presence (instance_id);
ALTER TABLE presence ENABLE ROW LEVEL SECURITY;

-- p_active null means the person left this instance. Everyone is told only when the visible state changed.
CREATE FUNCTION authz.set_presence(p_workspace uuid, p_user uuid, p_instance uuid, p_active boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_before boolean; v_after boolean;
BEGIN
  SELECT bool_or(active) INTO v_before FROM presence WHERE workspace_id = p_workspace AND user_id = p_user AND expires_at > now();
  IF p_active IS NULL THEN
    DELETE FROM presence WHERE workspace_id = p_workspace AND user_id = p_user AND instance_id = p_instance;
  ELSE
    INSERT INTO presence (workspace_id, user_id, instance_id, active, expires_at)
      VALUES (p_workspace, p_user, p_instance, p_active, now() + interval '90 seconds')
      ON CONFLICT (workspace_id, user_id, instance_id) DO UPDATE SET active = excluded.active, expires_at = excluded.expires_at;
  END IF;
  SELECT bool_or(active) INTO v_after FROM presence WHERE workspace_id = p_workspace AND user_id = p_user AND expires_at > now();
  IF v_before IS DISTINCT FROM v_after THEN
    PERFORM pg_notify('tb_presence', json_build_object('w', p_workspace)::text);
  END IF;
END $$;

-- Keeps one instance's rows alive, and removes rows of instances that stopped without saying so.
CREATE FUNCTION authz.extend_presence(p_instance uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid;
BEGIN
  UPDATE presence SET expires_at = now() + interval '90 seconds' WHERE instance_id = p_instance;
  FOR v_workspace IN
    WITH gone AS (DELETE FROM presence WHERE expires_at <= now() RETURNING workspace_id) SELECT DISTINCT workspace_id FROM gone
  LOOP
    PERFORM pg_notify('tb_presence', json_build_object('w', v_workspace)::text);
  END LOOP;
END $$;

CREATE FUNCTION authz.clear_presence(p_instance uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid;
BEGIN
  FOR v_workspace IN
    WITH gone AS (DELETE FROM presence WHERE instance_id = p_instance RETURNING workspace_id) SELECT DISTINCT workspace_id FROM gone
  LOOP
    PERFORM pg_notify('tb_presence', json_build_object('w', v_workspace)::text);
  END LOOP;
END $$;

CREATE FUNCTION authz.presence_of(p_workspace uuid) RETURNS TABLE (user_id uuid, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.user_id, bool_or(p.active) FROM presence p
  JOIN memberships m ON m.workspace_id = p.workspace_id AND m.user_id = p.user_id AND m.status = 'active'
  WHERE p.workspace_id = p_workspace AND p.expires_at > now() GROUP BY p.user_id
$$;

------------------------------------------------------------------ maintenance

-- The event log is a catch-up buffer. A client older than this loads a fresh page instead.
CREATE FUNCTION authz.expire_events(p_days integer) RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH gone AS (DELETE FROM room_events WHERE created_at < now() - make_interval(days => greatest(p_days, 1)) RETURNING 1)
  SELECT count(*) FROM gone
$$;

CREATE FUNCTION authz.expire_counters() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM rate_counters WHERE resets_at < now() - interval '1 hour'
$$;

-- Expired sign-in state. The library removes some of these rows itself, but only when it happens to read them.
CREATE FUNCTION authz.expire_auth() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  DELETE FROM auth."session" WHERE "expiresAt" < now();
  DELETE FROM auth."verification" WHERE "expiresAt" < now() - interval '1 day';
  DELETE FROM auth."rateLimit" WHERE "lastRequest" < (extract(epoch FROM now() - interval '1 day') * 1000)::bigint
$$;

REVOKE ALL ON FUNCTION
  authz.take(text, integer, integer), authz.set_presence(uuid, uuid, uuid, boolean), authz.extend_presence(uuid),
  authz.clear_presence(uuid), authz.presence_of(uuid), authz.expire_events(integer), authz.expire_counters(), authz.expire_auth()
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  authz.take(text, integer, integer), authz.set_presence(uuid, uuid, uuid, boolean), authz.extend_presence(uuid),
  authz.clear_presence(uuid), authz.presence_of(uuid) TO app;
GRANT EXECUTE ON FUNCTION authz.expire_events(integer), authz.expire_counters(), authz.expire_auth() TO worker;
