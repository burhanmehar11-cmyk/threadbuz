-- Guests: people from another company with an account of their own, who take part in chosen conversations only.
-- They are not reviewers, who have no account and see one picture. A guest has the role of a member, so every rule for
-- regular staff that is not repeated here can only be too strict for them, never too loose.

ALTER TABLE memberships
  ADD COLUMN guest_of text CHECK (guest_of = btrim(guest_of) AND char_length(guest_of) BETWEEN 1 AND 80),
  ADD COLUMN guest_until timestamptz,
  ADD CONSTRAINT guests_are_members CHECK (guest_of IS NOT NULL AND role = 'member' AND NOT can_share OR guest_of IS NULL AND guest_until IS NULL);
CREATE INDEX memberships_guests ON memberships (workspace_id) WHERE guest_of IS NOT NULL;

ALTER TABLE invites
  ADD COLUMN guest_of text CHECK (guest_of = btrim(guest_of) AND char_length(guest_of) BETWEEN 1 AND 80),
  ADD COLUMN guest_until timestamptz,
  ADD COLUMN guest_rooms uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(guest_rooms) <= 20),
  ADD CONSTRAINT guest_invites CHECK (guest_of IS NOT NULL AND role = 'member' AND cardinality(guest_rooms) > 0 OR guest_of IS NULL AND guest_until IS NULL AND cardinality(guest_rooms) = 0);

------------------------------------------------------------------ who sees what

CREATE OR REPLACE FUNCTION authz.my_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
  WHERE m.workspace_id = authz.workspace_id() AND m.user_id = authz.user_id()
    AND m.status = 'active' AND (m.guest_until IS NULL OR m.guest_until > now()) AND w.status IN ('active', 'read_only')
$$;

CREATE OR REPLACE FUNCTION authz.my_workspaces() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.workspace_id FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
  WHERE m.user_id = authz.user_id() AND m.status = 'active' AND (m.guest_until IS NULL OR m.guest_until > now()) AND w.status IN ('active', 'read_only')
    AND (authz.workspace_id() IS NULL OR m.workspace_id = authz.workspace_id())
$$;

CREATE FUNCTION authz.am_guest() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM memberships WHERE workspace_id = authz.workspace_id() AND user_id = authz.user_id() AND guest_of IS NOT NULL)
$$;

-- Workspaces where this person is staff.
CREATE FUNCTION authz.my_teams() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.workspace_id FROM memberships m
  WHERE m.user_id = authz.user_id() AND m.guest_of IS NULL AND m.workspace_id IN (SELECT authz.my_workspaces())
$$;

CREATE FUNCTION authz.guests() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT user_id FROM memberships WHERE workspace_id = authz.workspace_id() AND guest_of IS NOT NULL
$$;

-- The people a guest shares a conversation with. Everybody else does not exist for them.
CREATE FUNCTION authz.people_near(p_workspace uuid, p_guest uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT other.user_id FROM room_members mine JOIN room_members other ON other.room_id = mine.room_id
  WHERE mine.workspace_id = p_workspace AND mine.user_id = p_guest
$$;
CREATE FUNCTION authz.my_company() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT authz.user_id() UNION SELECT authz.people_near(authz.workspace_id(), authz.user_id()) WHERE authz.my_role() IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION authz.readable_rooms() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.id FROM rooms r
  WHERE r.workspace_id = authz.workspace_id() AND authz.my_role() IS NOT NULL
    AND ((r.kind = 'public' AND NOT authz.am_guest()) OR EXISTS (
      SELECT 1 FROM room_members rm WHERE rm.room_id = r.id AND rm.user_id = authz.user_id()))
$$;

CREATE OR REPLACE FUNCTION authz.room_audience(p_workspace uuid, p_room uuid) RETURNS TABLE (user_id uuid, joined boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.user_id, rm.user_id IS NOT NULL
  FROM rooms r
  JOIN workspaces w ON w.id = r.workspace_id AND w.status IN ('active', 'read_only')
  JOIN memberships m ON m.workspace_id = r.workspace_id AND m.status = 'active' AND (m.guest_until IS NULL OR m.guest_until > now())
  LEFT JOIN room_members rm ON rm.room_id = r.id AND rm.user_id = m.user_id
  WHERE r.workspace_id = p_workspace AND r.id = p_room AND ((r.kind = 'public' AND m.guest_of IS NULL) OR rm.user_id IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION authz.active_members(p_workspace uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.user_id FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
  WHERE m.workspace_id = p_workspace AND m.status = 'active' AND (m.guest_until IS NULL OR m.guest_until > now()) AND w.status IN ('active', 'read_only')
$$;

-- For the gateway: whom each guest of a workspace may know to be there.
CREATE FUNCTION authz.guest_sight(p_workspace uuid) RETURNS TABLE (guest_id uuid, user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.user_id, near.id FROM memberships m LEFT JOIN LATERAL authz.people_near(m.workspace_id, m.user_id) AS near (id) ON true
  WHERE m.workspace_id = p_workspace AND m.guest_of IS NOT NULL AND m.status = 'active'
$$;

DROP POLICY read_colleagues ON memberships;
CREATE POLICY read_colleagues ON memberships FOR SELECT TO app USING (
  workspace_id IN (SELECT authz.my_teams())
  OR workspace_id IN (SELECT authz.my_workspaces()) AND user_id = (SELECT authz.user_id())
  OR workspace_id = (SELECT authz.workspace_id()) AND user_id IN (SELECT authz.my_company()));
DROP POLICY see_colleagues ON avatars;
CREATE POLICY see_colleagues ON avatars FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IS NOT NULL
  AND (NOT (SELECT authz.am_guest()) OR user_id IN (SELECT authz.my_company())));
-- What the host pays, stores and does for clients is none of a guest's business.
DROP POLICY read_plan ON entitlements;
CREATE POLICY read_plan ON entitlements FOR SELECT TO app USING (workspace_id IN (SELECT authz.my_teams()));
DROP POLICY read_usage ON usage;
CREATE POLICY read_usage ON usage FOR SELECT TO app USING (workspace_id IN (SELECT authz.my_teams()));
DROP POLICY read_projects ON projects;
CREATE POLICY read_projects ON projects FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IS NOT NULL AND NOT (SELECT authz.am_guest()));

-- Guests bring nobody in. Where a guest gets in is decided by whoever runs the workspace.
DROP POLICY add_participants ON room_members;
CREATE POLICY add_participants ON room_members FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()) AND NOT (SELECT authz.am_guest())
    AND ((SELECT authz.my_role()) IN ('owner', 'admin') OR user_id NOT IN (SELECT authz.guests())));
DROP POLICY remove_participants ON room_members;
CREATE POLICY remove_participants ON room_members FOR DELETE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.joined_rooms()) AND (NOT (SELECT authz.am_guest()) OR user_id = (SELECT authz.user_id())));

------------------------------------------------------------------ what they may do

CREATE OR REPLACE FUNCTION authz.create_room(p_room uuid, p_kind text, p_name text, p_topic text, p_members uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_user uuid := authz.user_id();
BEGIN
  IF authz.my_role() IS NULL OR NOT EXISTS (SELECT 1 FROM workspaces WHERE id = v_workspace AND status = 'active') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
  IF authz.am_guest() OR (authz.my_role() = 'member' AND p_members && ARRAY(SELECT authz.guests())) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF p_kind NOT IN ('public', 'private') THEN RAISE EXCEPTION 'invalid_kind' USING ERRCODE = 'TB400'; END IF;
  INSERT INTO rooms (id, workspace_id, kind, name, topic, created_by) VALUES (p_room, v_workspace, p_kind, p_name, p_topic, v_user);
  INSERT INTO room_members (workspace_id, room_id, user_id)
    SELECT v_workspace, p_room, m.user_id FROM memberships m
    WHERE m.workspace_id = v_workspace AND m.status = 'active' AND (m.user_id = v_user OR m.user_id = ANY (p_members));
  PERFORM authz.append_event(v_workspace, p_room, 'room.created', p_room, v_user);
  PERFORM authz.notify_user(v_workspace, rm.user_id, 'rooms') FROM room_members rm WHERE rm.room_id = p_room;
END $$;

CREATE OR REPLACE FUNCTION authz.open_dm(p_room uuid, p_other uuid) RETURNS uuid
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
  IF authz.am_guest() AND EXISTS (SELECT 1 FROM unnest(ARRAY[p_other]) AS x WHERE x NOT IN (SELECT authz.my_company())) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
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

CREATE OR REPLACE FUNCTION authz.open_group(p_room uuid, p_others uuid[]) RETURNS uuid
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
  IF authz.am_guest() AND EXISTS (SELECT 1 FROM unnest(v_people) AS x WHERE x NOT IN (SELECT authz.my_company())) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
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

CREATE OR REPLACE FUNCTION authz.may_share() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m WHERE m.workspace_id = authz.workspace_id() AND m.user_id = authz.user_id()
      AND m.guest_of IS NULL AND (m.can_share OR m.role IN ('owner', 'admin')) AND authz.my_role() IS NOT NULL)
$$;

CREATE OR REPLACE FUNCTION authz.require_review_part(v review_versions) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF authz.am_guest() OR v.room_id NOT IN (SELECT authz.joined_rooms()) OR NOT (authz.may_share() OR authz.user_id() IN (v.author_id, v.sent_by)
     OR EXISTS (SELECT 1 FROM deliverables WHERE id = v.deliverable_id AND owner_id = authz.user_id())) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
END $$;

------------------------------------------------------------------ coming and going

DROP FUNCTION authz.peek_invite(bytea);
CREATE FUNCTION authz.peek_invite(p_digest bytea)
RETURNS TABLE (kind text, email text, workspace_id uuid, workspace_name text, role text, state text, guest_of text, guest_until timestamptz, guest_rooms text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT 'member', i.email, w.id, w.name, i.role,
    CASE WHEN i.consumed_at IS NOT NULL THEN 'used' WHEN i.revoked_at IS NOT NULL THEN 'revoked'
         WHEN i.expires_at <= now() THEN 'expired' WHEN w.status <> 'active' THEN 'unavailable' ELSE 'open' END,
    i.guest_of, i.guest_until, ARRAY(SELECT r.name FROM rooms r WHERE r.workspace_id = i.workspace_id AND r.id = ANY (i.guest_rooms) AND r.archived_at IS NULL ORDER BY r.name)
  FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE i.token_digest = p_digest
  UNION ALL
  SELECT 'owner', o.email, o.workspace_id, NULL, 'owner',
    CASE WHEN o.consumed_at IS NOT NULL THEN 'used' WHEN o.expires_at <= now() THEN 'expired' ELSE 'open' END, NULL, NULL, '{}'::text[]
  FROM operator_invites o WHERE o.token_digest = p_digest
$$;

-- Guests do not take seats. There are at most five for each seat of the plan.
CREATE OR REPLACE FUNCTION authz.accept_invite(p_digest bytea, p_display_name text)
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
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE workspace_id = v_invite.workspace_id AND user_id = v_user.id AND status = 'active') THEN
    IF v_invite.guest_until <= now() THEN RAISE EXCEPTION 'invite_expired' USING ERRCODE = 'TB409'; END IF;
    IF v_invite.guest_of IS NULL AND (SELECT count(*) FROM memberships WHERE workspace_id = v_invite.workspace_id AND status = 'active' AND guest_of IS NULL) >= v_limit THEN
      RAISE EXCEPTION 'seat_limit' USING ERRCODE = 'TB409';
    ELSIF v_invite.guest_of IS NOT NULL AND (SELECT count(*) FROM memberships WHERE workspace_id = v_invite.workspace_id AND status = 'active' AND guest_of IS NOT NULL) >= 5 * v_limit THEN
      RAISE EXCEPTION 'guest_limit' USING ERRCODE = 'TB409';
    END IF;
  END IF;

  INSERT INTO memberships (workspace_id, user_id, role, display_name, guest_of, guest_until)
    VALUES (v_invite.workspace_id, v_user.id, v_invite.role, btrim(p_display_name), v_invite.guest_of, v_invite.guest_until)
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET
      role = CASE WHEN memberships.status = 'active' THEN memberships.role ELSE excluded.role END,
      guest_of = CASE WHEN memberships.status = 'active' THEN memberships.guest_of ELSE excluded.guest_of END,
      guest_until = CASE WHEN memberships.status = 'active' THEN memberships.guest_until ELSE excluded.guest_until END,
      can_share = CASE WHEN memberships.status = 'active' THEN memberships.can_share ELSE false END,
      status = 'active', display_name = excluded.display_name, removed_at = NULL,
      joined_at = CASE WHEN memberships.status = 'active' THEN memberships.joined_at ELSE now() END;
  UPDATE invites SET consumed_at = now(), consumed_by = v_user.id WHERE id = v_invite.id;

  FOR v_room IN SELECT id, head_seq FROM rooms WHERE workspace_id = v_invite.workspace_id AND CASE WHEN v_invite.guest_of IS NULL THEN is_default ELSE id = ANY (v_invite.guest_rooms) AND kind <> 'dm' AND archived_at IS NULL END ORDER BY id FOR UPDATE LOOP
    INSERT INTO room_members (workspace_id, room_id, user_id, last_read_seq)
      VALUES (v_invite.workspace_id, v_room.id, v_user.id, v_room.head_seq) ON CONFLICT DO NOTHING;
    IF FOUND THEN PERFORM authz.append_event(v_invite.workspace_id, v_room.id, 'member.joined', v_user.id, v_user.id); END IF;
  END LOOP;
  PERFORM authz.notify_workspace(v_invite.workspace_id, 'members');
  RETURN v_invite.workspace_id;
END $$;

CREATE OR REPLACE FUNCTION authz.change_member(p_target uuid, p_role text, p_status text, p_can_share boolean) RETURNS void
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
  IF v_current.guest_of IS NOT NULL AND (coalesce(p_role, 'member') <> 'member' OR p_can_share) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF p_status = 'active' AND v_current.status <> 'active' AND v_current.guest_of IS NULL AND
     (SELECT count(*) FROM memberships WHERE workspace_id = v_workspace AND status = 'active' AND guest_of IS NULL) >=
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

-- Another day, or none. Only for somebody who still has access.
CREATE FUNCTION authz.set_guest_end(p_target uuid, p_until timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF coalesce(authz.my_role(), '') NOT IN ('owner', 'admin') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  UPDATE memberships SET guest_until = p_until WHERE workspace_id = authz.workspace_id() AND user_id = p_target AND guest_of IS NOT NULL AND status <> 'removed';
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'members');
END $$;

-- Ends one guest's access in every conversation. The caller has decided that it ends.
CREATE FUNCTION authz.let_go(p_workspace uuid, p_guest uuid, p_actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room uuid;
BEGIN
  UPDATE memberships SET status = 'removed', removed_at = now() WHERE workspace_id = p_workspace AND user_id = p_guest AND guest_of IS NOT NULL AND status <> 'removed';
  IF NOT FOUND THEN RETURN; END IF;
  FOR v_room IN SELECT r.id FROM rooms r JOIN room_members rm ON rm.room_id = r.id
    WHERE r.workspace_id = p_workspace AND rm.user_id = p_guest AND r.kind <> 'dm' ORDER BY r.id FOR UPDATE OF r
  LOOP
    DELETE FROM room_members WHERE room_id = v_room AND user_id = p_guest;
    PERFORM authz.append_event(p_workspace, v_room, 'member.left', p_guest, p_actor);
  END LOOP;
  PERFORM authz.notify_user(p_workspace, p_guest, 'access');
END $$;

-- A whole company at once, with its open invitations. Returns how many people it was.
CREATE FUNCTION authz.disconnect_company(p_company text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_guest uuid; v_count integer := 0;
BEGIN
  PERFORM 1 FROM entitlements WHERE workspace_id = v_workspace FOR UPDATE;
  IF coalesce(authz.my_role(), '') NOT IN ('owner', 'admin') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  UPDATE invites SET revoked_at = now() WHERE workspace_id = v_workspace AND lower(guest_of) = lower(btrim(p_company)) AND consumed_at IS NULL AND revoked_at IS NULL;
  FOR v_guest IN SELECT user_id FROM memberships WHERE workspace_id = v_workspace AND lower(guest_of) = lower(btrim(p_company)) AND status <> 'removed' ORDER BY user_id LOOP
    PERFORM authz.let_go(v_workspace, v_guest, authz.user_id());
    v_count := v_count + 1;
  END LOOP;
  PERFORM authz.notify_workspace(v_workspace, 'members');
  RETURN v_count;
END $$;

-- The rules above refuse from the minute itself. This tidies up behind it and closes open tabs.
CREATE FUNCTION authz.end_guests() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record; v_count integer := 0;
BEGIN
  FOR r IN SELECT workspace_id, user_id FROM memberships WHERE guest_until <= now() AND status <> 'removed' ORDER BY workspace_id, user_id LIMIT 200 LOOP
    PERFORM 1 FROM entitlements WHERE workspace_id = r.workspace_id FOR UPDATE;
    PERFORM authz.let_go(r.workspace_id, r.user_id, r.user_id);
    PERFORM authz.notify_workspace(r.workspace_id, 'members');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION authz.am_guest(), authz.my_teams(), authz.guests(), authz.people_near(uuid, uuid), authz.my_company(), authz.guest_sight(uuid), authz.peek_invite(bytea),
  authz.set_guest_end(uuid, timestamptz), authz.let_go(uuid, uuid, uuid), authz.disconnect_company(text), authz.end_guests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.am_guest(), authz.my_teams(), authz.guests(), authz.my_company(), authz.guest_sight(uuid), authz.peek_invite(bytea),
  authz.set_guest_end(uuid, timestamptz), authz.disconnect_company(text) TO app;
GRANT EXECUTE ON FUNCTION authz.end_guests() TO worker;
