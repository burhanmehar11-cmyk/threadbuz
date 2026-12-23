-- Notifications on devices, and who gets into a workspace: a second step for everybody, or the company's own sign-in.

------------------------------------------------------------------ devices

-- A browser or installed app that wants to be told. It ends with the session it was made in: signing out, an ended
-- session or a changed password silence it in the same moment.
CREATE TABLE push_devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE REFERENCES auth.session (id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (char_length(endpoint) <= 1000),
  p256dh bytea NOT NULL CHECK (octet_length(p256dh) = 65),
  auth bytea NOT NULL CHECK (octet_length(auth) = 16),
  -- A lock screen is read by others. Names are shown only where somebody asked for them, and what was written never is.
  names boolean NOT NULL DEFAULT false,
  quiet_from time,
  quiet_to time,
  quiet_days integer[] NOT NULL DEFAULT '{}',
  zone text NOT NULL DEFAULT 'UTC',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user ON push_devices (user_id);
ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_devices ON push_devices FOR SELECT TO app USING (user_id = (SELECT authz.user_id()));
CREATE POLICY drop_devices ON push_devices FOR DELETE TO app USING (user_id = (SELECT authz.user_id()));
GRANT SELECT (id, user_id, session_id, names), DELETE ON push_devices TO app;

-- One browser has one address. When another account signs in there, the address moves to it.
CREATE FUNCTION authz.add_device(p_id uuid, p_session uuid, p_endpoint text, p_key bytea, p_auth bytea, p_names boolean, p_from time, p_to time, p_days integer[], p_zone text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.session WHERE id = p_session AND "userId" = authz.user_id()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  DELETE FROM push_devices WHERE endpoint = p_endpoint OR session_id = p_session;
  INSERT INTO push_devices (id, user_id, session_id, endpoint, p256dh, auth, names, quiet_from, quiet_to, quiet_days, zone)
    VALUES (p_id, authz.user_id(), p_session, p_endpoint, p_key, p_auth, p_names, p_from, p_to, p_days, CASE WHEN EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = p_zone) THEN p_zone ELSE 'UTC' END);
END $$;

CREATE FUNCTION authz.queue_push(p_workspace uuid, p_user uuid, p_message uuid, p_kind text, p_event uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data, max_attempts)
    SELECT gen_random_uuid(), p_workspace, 'notify', 'push.send', 'push:' || p_user || ':' || p_event, jsonb_build_object('user', p_user, 'message', p_message, 'kind', p_kind), 3
    WHERE EXISTS (SELECT 1 FROM push_devices WHERE user_id = p_user) ON CONFLICT (dedupe_key) DO NOTHING
$$;
-- The same things that stand in somebody's list of activity, except reactions: those can wait.
CREATE FUNCTION authz.push_activity() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.queue_push(NEW.workspace_id, NEW.user_id, NEW.message_id, NEW.type, NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER push_activity AFTER INSERT ON inbox FOR EACH ROW WHEN (NEW.type <> 'reaction') EXECUTE FUNCTION authz.push_activity();
-- Direct messages, and channels in which somebody wants to hear about everything.
CREATE FUNCTION authz.push_message() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.queue_push(NEW.workspace_id, rm.user_id, NEW.id, 'message', NEW.id) FROM room_members rm JOIN rooms r ON r.id = rm.room_id
    WHERE rm.workspace_id = NEW.workspace_id AND rm.room_id = NEW.room_id AND rm.user_id <> NEW.sender_id AND (r.kind = 'dm' OR rm.notify = 'all') AND EXISTS (SELECT 1 FROM push_devices d WHERE d.user_id = rm.user_id)
      AND NOT EXISTS (SELECT 1 FROM imported_messages i WHERE i.message_id = NEW.id);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER push_message AFTER INSERT ON messages DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind = 'user') EXECUTE FUNCTION authz.push_message();

------------------------------------------------------------------ the door

ALTER TABLE workspaces ADD COLUMN require_two_step boolean NOT NULL DEFAULT false, ADD COLUMN exports_by_owners boolean NOT NULL DEFAULT false;
GRANT UPDATE (require_two_step, exports_by_owners) ON workspaces TO app;

CREATE TABLE company_sign_on (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  issuer text NOT NULL CHECK (char_length(issuer) <= 500),
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 300),
  secret bytea NOT NULL,
  -- On: nobody but owners and guests gets in without it. Owners keep a way in for the day the company's sign-in fails.
  required boolean NOT NULL DEFAULT false,
  -- On: whoever the company vouches for becomes a member by themselves.
  provision boolean NOT NULL DEFAULT false,
  -- And only with an address of this domain: a service such as Google vouches for half the world.
  domain text,
  hours integer NOT NULL DEFAULT 12 CHECK (hours BETWEEN 1 AND 168),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT provision OR domain IS NOT NULL)
);
-- Which person of the company somebody is. The first time decides, by the address both sides have confirmed.
CREATE TABLE company_people (
  workspace_id uuid NOT NULL REFERENCES company_sign_on (workspace_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 300),
  PRIMARY KEY (workspace_id, user_id),
  UNIQUE (workspace_id, subject)
);
CREATE INDEX company_people_user ON company_people (user_id);
CREATE TABLE company_attempts (
  state_digest bytea PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES company_sign_on (workspace_id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL REFERENCES auth.session (id) ON DELETE CASCADE,
  nonce text NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX company_attempts_workspace ON company_attempts (workspace_id);
CREATE INDEX company_attempts_session ON company_attempts (session_id);
-- Proof that this session passed the company's sign-in, for this workspace and for a while.
CREATE TABLE company_passes (
  session_id uuid NOT NULL REFERENCES auth.session (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES company_sign_on (workspace_id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (session_id, workspace_id)
);
CREATE INDEX company_passes_workspace ON company_passes (workspace_id);
ALTER TABLE company_sign_on ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_passes ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_company ON company_sign_on FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) = 'owner') WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) = 'owner');
GRANT SELECT (workspace_id, issuer, client_id, required, provision, domain, hours), INSERT, DELETE, UPDATE (required, provision, domain, hours, updated_at) ON company_sign_on TO app;

-- What keeps this session out, if anything. Asked with every request to a workspace.
CREATE FUNCTION authz.door(p_session uuid, p_two_step boolean) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE
    WHEN w.require_two_step AND NOT p_two_step AND authz.has_password() THEN 'two_step_required'
    WHEN c.required AND m.role <> 'owner' AND m.guest_of IS NULL AND NOT EXISTS (SELECT 1 FROM company_passes p WHERE p.session_id = p_session AND p.workspace_id = w.id AND p.expires_at > now()) THEN 'sso_required' END
  FROM workspaces w JOIN memberships m ON m.workspace_id = w.id AND m.user_id = authz.user_id() LEFT JOIN company_sign_on c ON c.workspace_id = w.id
  WHERE w.id = authz.workspace_id()
$$;

-- Somebody sets out to the company's sign-in. Members may, and strangers only where it makes them members.
CREATE FUNCTION authz.begin_company(p_workspace uuid, p_session uuid, p_state bytea, p_nonce text, p_verifier text) RETURNS TABLE (issuer text, client_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c company_sign_on%ROWTYPE; v_status text;
BEGIN
  SELECT x.* INTO c FROM company_sign_on x JOIN workspaces w ON w.id = x.workspace_id WHERE x.workspace_id = p_workspace AND w.status IN ('active', 'read_only');
  SELECT status INTO v_status FROM memberships WHERE workspace_id = p_workspace AND user_id = authz.user_id();
  IF c.workspace_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.session WHERE id = p_session AND "userId" = authz.user_id()) OR NOT (v_status IS NOT DISTINCT FROM 'active' OR v_status IS NULL AND c.provision) THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404';
  END IF;
  DELETE FROM company_attempts WHERE expires_at < now() OR (session_id = p_session AND workspace_id = p_workspace);
  INSERT INTO company_attempts (state_digest, workspace_id, user_id, session_id, nonce, verifier) VALUES (p_state, p_workspace, authz.user_id(), p_session, p_nonce, p_verifier);
  RETURN QUERY SELECT c.issuer, c.client_id;
END $$;
-- They come back. An attempt counts once, and only in the browser session that began it.
CREATE FUNCTION authz.end_attempt(p_state bytea, p_session uuid) RETURNS TABLE (workspace_id uuid, nonce text, verifier text, issuer text, client_id text, secret bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH a AS (DELETE FROM company_attempts WHERE state_digest = p_state AND session_id = p_session AND user_id = authz.user_id() RETURNING *)
  SELECT a.workspace_id, a.nonce, a.verifier, c.issuer, c.client_id, c.secret FROM a JOIN company_sign_on c ON c.workspace_id = a.workspace_id WHERE a.expires_at > now()
$$;
-- The company vouched for them. Returns what stands in the way, or nothing.
CREATE FUNCTION authz.give_pass(p_workspace uuid, p_session uuid, p_subject text, p_email text, p_name text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c company_sign_on%ROWTYPE; v_user uuid := authz.user_id(); v_known text; v_status text; v_guest text; v_limit integer; r record;
BEGIN
  SELECT * INTO c FROM company_sign_on WHERE workspace_id = p_workspace FOR UPDATE;
  IF c.workspace_id IS NULL OR NOT EXISTS (SELECT 1 FROM auth.session WHERE id = p_session AND "userId" = v_user) THEN RETURN 'failed'; END IF;
  SELECT subject INTO v_known FROM company_people WHERE workspace_id = p_workspace AND user_id = v_user;
  IF v_known IS NULL AND (EXISTS (SELECT 1 FROM company_people WHERE workspace_id = p_workspace AND subject = p_subject)
      OR NOT EXISTS (SELECT 1 FROM auth."user" WHERE id = v_user AND "emailVerified" AND lower(email) = lower(p_email))) OR v_known <> p_subject THEN RETURN 'other_person'; END IF;
  SELECT status, guest_of INTO v_status, v_guest FROM memberships WHERE workspace_id = p_workspace AND user_id = v_user;
  -- Whoever was removed or suspended comes back only through a person.
  IF v_guest IS NOT NULL OR v_status <> 'active' OR v_status IS NULL AND NOT (c.provision AND split_part(lower(p_email), '@', 2) = c.domain) THEN RETURN 'not_member'; END IF;
  IF v_status IS NULL THEN
    SELECT e.seat_limit INTO v_limit FROM entitlements e JOIN workspaces w ON w.id = e.workspace_id WHERE e.workspace_id = p_workspace AND w.status = 'active' FOR UPDATE OF e;
    IF v_limit IS NULL OR (SELECT count(*) FROM memberships WHERE workspace_id = p_workspace AND status = 'active' AND guest_of IS NULL) >= v_limit THEN RETURN 'full'; END IF;
    INSERT INTO memberships (workspace_id, user_id, role, display_name) VALUES (p_workspace, v_user, 'member', left(coalesce(nullif(btrim(p_name), ''), split_part(p_email, '@', 1)), 80));
    FOR r IN SELECT id, head_seq FROM rooms WHERE workspace_id = p_workspace AND is_default ORDER BY id FOR UPDATE LOOP
      INSERT INTO room_members (workspace_id, room_id, user_id, last_read_seq) VALUES (p_workspace, r.id, v_user, r.head_seq);
      PERFORM authz.append_event(p_workspace, r.id, 'member.joined', v_user, v_user);
    END LOOP;
    INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id, detail) VALUES (gen_random_uuid(), p_workspace, 'staff', v_user, 'member.joined', 'member', v_user, '{"by":"company"}');
    PERFORM authz.notify_workspace(p_workspace, 'members');
  END IF;
  INSERT INTO company_people (workspace_id, user_id, subject) VALUES (p_workspace, v_user, p_subject) ON CONFLICT DO NOTHING;
  INSERT INTO company_passes (session_id, workspace_id, expires_at) VALUES (p_session, p_workspace, now() + make_interval(hours => c.hours)) ON CONFLICT (session_id, workspace_id) DO UPDATE SET expires_at = excluded.expires_at;
  RETURN NULL;
END $$;
-- Nobody switches the requirement on before they have come through themselves with these settings.
CREATE FUNCTION authz.passed_company(p_session uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM company_passes WHERE session_id = p_session AND workspace_id = authz.workspace_id() AND expires_at > now())
$$;

------------------------------------------------------------------ what a device is told

-- Decided right before sending: still a member, still allowed in, still unread, not looking at it right now.
CREATE FUNCTION authz.push_about(p_user uuid, p_message uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE m messages%ROWTYPE; r rooms%ROWTYPE; rm room_members%ROWTYPE; v_two boolean; v_reminder boolean := p_kind = 'reminder';
BEGIN
  PERFORM set_config('app.user_id', p_user::text, true);
  SELECT * INTO m FROM messages WHERE id = p_message AND workspace_id = authz.workspace_id() AND deleted_at IS NULL;
  IF m.id IS NULL OR authz.my_role() IS NULL OR m.room_id NOT IN (SELECT authz.readable_rooms()) THEN RETURN NULL; END IF;
  SELECT * INTO r FROM rooms WHERE id = m.room_id;
  SELECT * INTO rm FROM room_members WHERE room_id = m.room_id AND user_id = p_user;
  IF NOT v_reminder AND (rm.user_id IS NULL OR rm.muted OR rm.notify = 'none' OR (m.root_id IS NULL AND rm.last_read_seq >= m.created_seq)
    OR EXISTS (SELECT 1 FROM inbox i WHERE i.user_id = p_user AND i.message_id = m.id AND i.type <> 'reaction' AND (i.read_at IS NOT NULL OR i.cleared_at IS NOT NULL))
    OR EXISTS (SELECT 1 FROM presence p WHERE p.user_id = p_user AND p.active AND p.expires_at > now())) THEN RETURN NULL; END IF;
  SELECT coalesce("twoFactorEnabled", false) INTO v_two FROM auth."user" WHERE id = p_user;
  RETURN jsonb_build_object(
    'workspace', (SELECT name FROM workspaces WHERE id = m.workspace_id), 'workspaceId', m.workspace_id, 'roomId', m.room_id, 'rootId', m.root_id, 'direct', r.kind = 'dm', 'room', r.name,
    'sender', coalesce((SELECT name FROM app_messages WHERE message_id = m.id), CASE WHEN m.kind = 'user' THEN (SELECT display_name FROM memberships WHERE workspace_id = m.workspace_id AND user_id = m.sender_id) END),
    'devices', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'key', encode(d.p256dh, 'base64'), 'auth', encode(d.auth, 'base64'), 'names', d.names)), '[]')
      FROM push_devices d JOIN auth.session s ON s.id = d.session_id AND s."expiresAt" > now() CROSS JOIN LATERAL (SELECT now() AT TIME ZONE d.zone AS at) l
      WHERE d.user_id = p_user AND authz.door(d.session_id, v_two) IS NULL
        AND NOT extract(dow FROM l.at)::integer = ANY (d.quiet_days)
        AND (d.quiet_from IS NULL OR d.quiet_to IS NULL OR NOT CASE WHEN d.quiet_from <= d.quiet_to THEN l.at::time >= d.quiet_from AND l.at::time < d.quiet_to ELSE l.at::time >= d.quiet_from OR l.at::time < d.quiet_to END)));
END $$;
CREATE FUNCTION authz.drop_device(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DELETE FROM push_devices WHERE id = p_id $$;

REVOKE ALL ON FUNCTION authz.add_device(uuid, uuid, text, bytea, bytea, boolean, time, time, integer[], text), authz.queue_push(uuid, uuid, uuid, text, uuid), authz.push_activity(), authz.push_message(), authz.door(uuid, boolean),
  authz.begin_company(uuid, uuid, bytea, text, text), authz.end_attempt(bytea, uuid), authz.give_pass(uuid, uuid, text, text, text), authz.passed_company(uuid), authz.push_about(uuid, uuid, text), authz.drop_device(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.add_device(uuid, uuid, text, bytea, bytea, boolean, time, time, integer[], text), authz.door(uuid, boolean), authz.begin_company(uuid, uuid, bytea, text, text), authz.end_attempt(bytea, uuid),
  authz.give_pass(uuid, uuid, text, text, text), authz.passed_company(uuid) TO app;
GRANT EXECUTE ON FUNCTION authz.push_about(uuid, uuid, text), authz.drop_device(uuid) TO worker;
