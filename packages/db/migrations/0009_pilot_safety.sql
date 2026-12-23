-- What real clients need before they come: a budget for mail, a way out with one's data, and a way to be forgotten.

------------------------------------------------------------------ mail

-- What went out on each day (UTC). Providers count this way.
CREATE TABLE mail_days (
  day date PRIMARY KEY,
  signin integer NOT NULL DEFAULT 0,
  other integer NOT NULL DEFAULT 0
);
ALTER TABLE mail_days ENABLE ROW LEVEL SECURITY;

-- Takes one message out of today's budget, or gives one back. Sign-in and recovery always find their reserved share.
CREATE FUNCTION authz.take_mail(p_signin boolean, p_limit integer, p_reserve integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE d mail_days; v_day date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  INSERT INTO mail_days (day) VALUES (v_day) ON CONFLICT DO NOTHING;
  SELECT * INTO d FROM mail_days WHERE day = v_day FOR UPDATE;
  IF d.signin + d.other >= p_limit OR (NOT p_signin AND d.other + greatest(d.signin, p_reserve) >= p_limit) THEN RETURN false; END IF;
  UPDATE mail_days SET signin = signin + p_signin::int, other = other + (NOT p_signin)::int WHERE day = v_day;
  RETURN true;
END $$;
CREATE FUNCTION authz.return_mail(p_signin boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE mail_days SET signin = greatest(0, signin - p_signin::int), other = greatest(0, other - (NOT p_signin)::int) WHERE day = (now() AT TIME ZONE 'UTC')::date
$$;

------------------------------------------------------------------ export

-- A permission to download for an hour, for the person who asked. The data itself is never stored a second time.
CREATE TABLE export_jobs (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  pictures boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '1 hour',
  finished_at timestamptz,
  FOREIGN KEY (workspace_id, requested_by) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX export_jobs_requester ON export_jobs (workspace_id, requested_by);
ALTER TABLE export_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_exports ON export_jobs FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND requested_by = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND requested_by = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
GRANT SELECT, INSERT ON export_jobs TO app;
GRANT UPDATE (finished_at) ON export_jobs TO app;

------------------------------------------------------------------ deletion

-- Kept when everything else is gone, so that a restored copy can forget the same workspaces again. Numbers only.
CREATE TABLE deletions (
  workspace_id uuid PRIMARY KEY,
  requested_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(),
  purge_after timestamptz NOT NULL,
  purged_at timestamptz
);
ALTER TABLE deletions ENABLE ROW LEVEL SECURITY;

-- Access ends in this transaction. The rows go a few days later, so that a mistake can still be undone by the operator.
CREATE FUNCTION authz.request_deletion(p_days integer) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id(); v_after timestamptz := now() + make_interval(days => p_days);
BEGIN
  IF authz.my_role() IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id)
    VALUES (gen_random_uuid(), v_workspace, 'staff', authz.user_id(), 'workspace.deletion_requested', 'workspace', v_workspace::text);
  INSERT INTO deletions (workspace_id, requested_by, purge_after) VALUES (v_workspace, authz.user_id(), v_after)
    ON CONFLICT (workspace_id) DO UPDATE SET requested_by = excluded.requested_by, requested_at = now(), purge_after = excluded.purge_after, purged_at = NULL;
  UPDATE workspaces SET status = 'deleting' WHERE id = v_workspace;
  DELETE FROM outbox_jobs WHERE workspace_id = v_workspace AND state = 'queued';
  PERFORM authz.notify_user(v_workspace, m.user_id, 'access') FROM memberships m WHERE m.workspace_id = v_workspace AND m.status = 'active';
  RETURN v_after;
END $$;

-- Everything of one workspace, in the order in which its parts depend on each other. The bytes of its files follow by themselves.
CREATE FUNCTION authz.purge_workspace(p_workspace uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM deletions WHERE workspace_id = p_workspace) THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  UPDATE workspaces SET status = 'deleting' WHERE id = p_workspace;
  DELETE FROM rooms WHERE workspace_id = p_workspace;
  DELETE FROM projects WHERE workspace_id = p_workspace;
  DELETE FROM audit_events WHERE workspace_id = p_workspace;
  DELETE FROM workspaces WHERE id = p_workspace;
  UPDATE deletions SET purged_at = now(), requested_by = NULL WHERE workspace_id = p_workspace;
END $$;
-- One at a time, so a large workspace never holds up the others.
CREATE FUNCTION authz.purge_due() RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid;
BEGIN
  SELECT workspace_id INTO v_workspace FROM deletions WHERE purged_at IS NULL AND purge_after <= now() ORDER BY purge_after LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF v_workspace IS NULL THEN RETURN false; END IF;
  PERFORM authz.purge_workspace(v_workspace);
  RETURN true;
END $$;

------------------------------------------------------------------ retention

CREATE FUNCTION authz.expire_records(p_audit_days integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM export_jobs WHERE created_at < now() - interval '30 days';
  DELETE FROM mail_days WHERE day < now() - interval '90 days';
  DELETE FROM audit_events WHERE created_at < now() - make_interval(days => greatest(p_audit_days, 30));
$$;

-- What an operator needs to see, without a word of anybody's conversation.
CREATE FUNCTION authz.health() RETURNS TABLE (queued bigint, overdue_seconds bigint, failed_today bigint, mail_signin integer, mail_other integer, discarded bigint, deletions_waiting bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (SELECT count(*) FROM outbox_jobs WHERE state IN ('queued', 'running')),
    (SELECT coalesce(greatest(0, extract(epoch FROM now() - min(run_at)))::bigint, 0) FROM outbox_jobs WHERE state = 'queued'),
    (SELECT count(*) FROM outbox_jobs WHERE state = 'failed' AND finished_at > now() - interval '1 day'),
    coalesce((SELECT signin FROM mail_days WHERE day = (now() AT TIME ZONE 'UTC')::date), 0),
    coalesce((SELECT other FROM mail_days WHERE day = (now() AT TIME ZONE 'UTC')::date), 0),
    (SELECT count(*) FROM discarded_objects), (SELECT count(*) FROM deletions WHERE purged_at IS NULL)
$$;

REVOKE ALL ON FUNCTION authz.take_mail(boolean, integer, integer), authz.return_mail(boolean), authz.request_deletion(integer), authz.purge_workspace(uuid),
  authz.purge_due(), authz.expire_records(integer), authz.health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.request_deletion(integer) TO app;
GRANT EXECUTE ON FUNCTION authz.take_mail(boolean, integer, integer), authz.return_mail(boolean), authz.purge_due(), authz.expire_records(integer), authz.health() TO worker;

-- How many messages the workspace holds. The number only, also of conversations the person can't read.
CREATE FUNCTION authz.count_messages() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*) FROM messages WHERE workspace_id = authz.workspace_id() AND deleted_at IS NULL AND authz.my_role() IN ('owner', 'admin')
$$;
CREATE FUNCTION authz.my_reviews_used() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN authz.my_role() IN ('owner', 'admin') THEN authz.reviews_used(authz.workspace_id()) END
$$;
-- Who signs in with Google has Google's second step. Who signs in with a password has ours.
CREATE FUNCTION authz.has_password() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM auth.account WHERE "userId" = authz.user_id() AND password IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION authz.count_messages(), authz.my_reviews_used(), authz.has_password() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.count_messages(), authz.my_reviews_used(), authz.has_password() TO app;

-- However somebody comes in, the record shows it.
CREATE FUNCTION authz.record_joining() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id)
    VALUES (gen_random_uuid(), NEW.workspace_id, 'staff', NEW.user_id, 'member.joined', 'member', NEW.user_id::text);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION authz.record_joining() FROM PUBLIC;
CREATE TRIGGER record_joining AFTER INSERT ON memberships FOR EACH ROW WHEN (NEW.status = 'active') EXECUTE FUNCTION authz.record_joining();
CREATE TRIGGER record_rejoining AFTER UPDATE OF status ON memberships FOR EACH ROW WHEN (NEW.status = 'active' AND OLD.status = 'removed') EXECUTE FUNCTION authz.record_joining();
