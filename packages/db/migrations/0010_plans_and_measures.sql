-- How well reviews go, what a workspace may use and for how long, and the operator's side of it.

------------------------------------------------------------------ measures (opt-in)

-- Off unless an owner turns it on. Even then only numbers leave the workspace: never names, addresses or words.
ALTER TABLE workspaces ADD COLUMN measures_shared boolean NOT NULL DEFAULT false;

CREATE FUNCTION authz.measure(p_workspace uuid)
RETURNS TABLE (sent bigint, decided bigint, approved bigint, unanswered bigint, first_decision_hours float8, median_hours float8, active_weeks bigint, review_weeks bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (SELECT count(*) FROM review_versions WHERE workspace_id = p_workspace AND sent_at IS NOT NULL),
    count(d.id), count(d.id) FILTER (WHERE d.outcome = 'approved'),
    (SELECT count(*) FROM review_versions WHERE workspace_id = p_workspace AND state = 'expired'),
    (extract(epoch FROM min(d.decided_at) - (SELECT created_at FROM workspaces WHERE id = p_workspace)) / 3600)::float8,
    (percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM d.decided_at - v.sent_at) / 3600))::float8,
    (SELECT count(DISTINCT date_trunc('week', created_at)) FROM messages WHERE workspace_id = p_workspace AND created_at > now() - interval '12 weeks'),
    (SELECT count(DISTINCT date_trunc('week', sent_at)) FROM review_versions WHERE workspace_id = p_workspace AND sent_at > now() - interval '12 weeks')
  FROM decisions d JOIN review_versions v ON v.id = d.version_id WHERE d.workspace_id = p_workspace
$$;
CREATE FUNCTION authz.my_measure()
RETURNS TABLE (sent bigint, decided bigint, approved bigint, unanswered bigint, first_decision_hours float8, median_hours float8, active_weeks bigint, review_weeks bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.* FROM authz.measure(authz.workspace_id()) m WHERE authz.my_role() IN ('owner', 'admin')
$$;

------------------------------------------------------------------ plans

ALTER TABLE entitlements ADD COLUMN grace_until timestamptz, ADD COLUMN ends_at_period_end boolean NOT NULL DEFAULT false, ADD COLUMN ended_at timestamptz;
-- Nobody was told yet when a trial ends. Those that run now get time to decide.
UPDATE entitlements SET period_end = now() + interval '60 days' WHERE state = 'trialing' AND period_end < now() + interval '60 days';

CREATE TABLE billing_accounts (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  provider text NOT NULL,
  customer text NOT NULL,
  subscription text NOT NULL,
  -- The newest event that counted. An older one that arrives later changes nothing.
  last_event_at timestamptz NOT NULL,
  UNIQUE (provider, subscription)
);
-- Everything a provider told us, once. No card data and no names.
CREATE TABLE billing_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  workspace_id uuid REFERENCES workspaces (id) ON DELETE CASCADE,
  kind text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL,
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX billing_events_workspace ON billing_events (workspace_id, received_at);
-- Somebody wants a plan where nothing can be paid yet. It is also the evidence that they do.
CREATE TABLE plan_requests (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  requested_by uuid NOT NULL,
  tier text NOT NULL CHECK (tier IN ('studio', 'agency')),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz
);
CREATE INDEX plan_requests_workspace ON plan_requests (workspace_id, created_at);
ALTER TABLE billing_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_requests ON plan_requests FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
CREATE POLICY make_request ON plan_requests FOR INSERT TO app WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND requested_by = (SELECT authz.user_id()) AND (SELECT authz.my_role()) = 'owner');
GRANT SELECT, INSERT ON plan_requests TO app;

-- The one place where a plan changes. Limits, state and what the workspace may still do always change together.
CREATE FUNCTION authz.set_plan(p_workspace uuid, p_tier text, p_state text, p_until timestamptz, p_source text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE e entitlements;
BEGIN
  SELECT * INTO e FROM entitlements WHERE workspace_id = p_workspace FOR UPDATE;
  PERFORM authz.apply_tier(p_workspace, p_tier, p_source);
  UPDATE entitlements SET state = p_state, period_end = p_until, ends_at_period_end = false,
      -- The month in which reviews are counted goes on when a plan is renewed.
      period_start = CASE WHEN e.tier = p_tier THEN e.period_start ELSE now() END,
      grace_until = CASE WHEN p_state = 'past_due' THEN coalesce(e.grace_until, now() + interval '7 days') END,
      ended_at = CASE WHEN p_state IN ('read_only', 'canceled') THEN coalesce(e.ended_at, now()) END
    WHERE workspace_id = p_workspace;
  UPDATE workspaces SET status = CASE WHEN p_state IN ('read_only', 'canceled') THEN 'read_only' ELSE 'active' END
    WHERE id = p_workspace AND status IN ('active', 'read_only');
  PERFORM authz.notify_workspace(p_workspace, 'workspace');
END $$;
CREATE FUNCTION authz.note(p_workspace uuid, p_kind text, p_actor uuid, p_action text, p_reason text, p_detail jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id, reason, detail)
    VALUES (gen_random_uuid(), p_workspace, p_kind, p_actor, p_action, 'plan', p_workspace::text, p_reason, coalesce(p_detail, '{}'))
$$;

/*
 * One message of the payment provider, already checked for its signature and translated. Answers with what it did:
 * applied, duplicate (seen before), stale (something newer is known), or unknown (no such workspace or subscription).
 */
CREATE FUNCTION authz.apply_billing(p_provider text, p_event text, p_kind text, p_at timestamptz, p_workspace uuid, p_tier text, p_until timestamptz, p_customer text, p_subscription text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE a billing_accounts; e entitlements; v_outcome text := 'applied'; v_there boolean;
BEGIN
  -- Two deliveries at the same moment wait for each other here.
  PERFORM 1 FROM entitlements WHERE workspace_id = p_workspace FOR UPDATE;
  v_there := FOUND;
  IF EXISTS (SELECT 1 FROM billing_events WHERE provider = p_provider AND event_id = p_event) THEN RETURN 'duplicate'; END IF;
  SELECT * INTO a FROM billing_accounts WHERE workspace_id = p_workspace FOR UPDATE;
  SELECT * INTO e FROM entitlements WHERE workspace_id = p_workspace;
  IF NOT v_there OR p_kind NOT IN ('active', 'past_due', 'ending', 'canceled') OR (p_kind = 'active' AND (p_tier IS NULL OR p_until IS NULL)) THEN v_outcome := 'unknown';
  ELSIF a.workspace_id IS NULL AND p_kind <> 'active' THEN v_outcome := 'unknown';
  ELSIF p_at < a.last_event_at THEN v_outcome := 'stale';
  -- What happens to a subscription that was replaced concerns nobody any more.
  ELSIF a.subscription <> p_subscription AND p_kind <> 'active' THEN v_outcome := 'stale';
  END IF;
  INSERT INTO billing_events (provider, event_id, workspace_id, kind, occurred_at, outcome) VALUES (p_provider, p_event, CASE WHEN v_there THEN p_workspace END, p_kind, p_at, v_outcome);
  IF v_outcome <> 'applied' THEN RETURN v_outcome; END IF;
  INSERT INTO billing_accounts VALUES (p_workspace, p_provider, p_customer, p_subscription, p_at)
    ON CONFLICT (workspace_id) DO UPDATE SET provider = excluded.provider, customer = excluded.customer, subscription = excluded.subscription, last_event_at = excluded.last_event_at;
  IF p_kind = 'ending' THEN UPDATE entitlements SET ends_at_period_end = true, updated_at = now() WHERE workspace_id = p_workspace;
  ELSE
    PERFORM authz.set_plan(p_workspace, CASE p_kind WHEN 'active' THEN p_tier ELSE e.tier END, p_kind, CASE p_kind WHEN 'active' THEN p_until ELSE e.period_end END, 'provider');
  END IF;
  UPDATE plan_requests SET handled_at = now() WHERE workspace_id = p_workspace AND handled_at IS NULL AND p_kind = 'active';
  PERFORM authz.note(p_workspace, 'system', NULL, 'plan.' || p_kind, NULL, jsonb_build_object('tier', coalesce(p_tier, e.tier)));
  RETURN 'applied';
END $$;

-- What time does to plans. The operator's own workspaces never run out.
CREATE FUNCTION authz.advance_plans(p_operator text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r record; v_count bigint := 0; v_state text;
BEGIN
  FOR r IN SELECT e.*, EXISTS (SELECT 1 FROM memberships m JOIN auth."user" u ON u.id = m.user_id
        WHERE m.workspace_id = e.workspace_id AND m.role = 'owner' AND m.status = 'active' AND lower(u.email) = lower(p_operator)) AS own
      FROM entitlements e JOIN workspaces w ON w.id = e.workspace_id AND w.status IN ('active', 'read_only')
      WHERE (e.state = 'trialing' AND e.period_end <= now()) OR (e.state = 'past_due' AND e.grace_until <= now())
        OR (e.state = 'active' AND e.period_end <= now() AND (e.ends_at_period_end OR e.source = 'manual'))
        -- Nothing was heard of the renewal. A few days are left for a message that is late.
        OR (e.state = 'active' AND e.source = 'provider' AND e.period_end <= now() - interval '3 days')
      ORDER BY e.workspace_id LIMIT 500 FOR UPDATE OF e SKIP LOCKED LOOP
    v_count := v_count + 1;
    IF r.own THEN
      PERFORM authz.set_plan(r.workspace_id, 'agency', 'active', NULL, 'manual');
    ELSIF r.state = 'active' AND r.source = 'provider' AND NOT r.ends_at_period_end THEN
      PERFORM authz.set_plan(r.workspace_id, r.tier, 'past_due', r.period_end, r.source);
      PERFORM authz.note(r.workspace_id, 'system', NULL, 'plan.past_due', NULL, NULL);
    ELSE
      v_state := CASE WHEN r.ends_at_period_end THEN 'canceled' ELSE 'read_only' END;
      PERFORM authz.set_plan(r.workspace_id, r.tier, v_state, r.period_end, r.source);
      PERFORM authz.note(r.workspace_id, 'system', NULL, 'plan.ended', NULL, jsonb_build_object('was', r.state));
    END IF;
  END LOOP;
  RETURN v_count;
END $$;

------------------------------------------------------------------ the operator's page
-- Its login reaches these functions and no table. None of them returns a word, a file or a client's address.

-- After a code from the authenticator app, one browser session may act for a while.
CREATE TABLE operator_sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  until timestamptz NOT NULL
);
ALTER TABLE operator_sessions ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION authz.ops_unlock(p_session uuid, p_user uuid, p_minutes integer) RETURNS timestamptz
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM operator_sessions WHERE until < now();
  INSERT INTO operator_sessions VALUES (p_session, p_user, now() + make_interval(mins => p_minutes)) ON CONFLICT (session_id) DO UPDATE SET until = excluded.until RETURNING until
$$;
CREATE FUNCTION authz.ops_unlocked(p_session uuid, p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM operator_sessions WHERE session_id = p_session AND user_id = p_user AND until > now())
$$;

CREATE FUNCTION authz.ops_overview() RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT json_build_object(
    'workspaces', (SELECT count(*) FROM workspaces), 'people', (SELECT count(DISTINCT user_id) FROM memberships WHERE status = 'active'),
    'activeWorkspaces', (SELECT count(DISTINCT workspace_id) FROM messages WHERE created_at > now() - interval '7 days'),
    'messages', (SELECT count(*) FROM messages), 'messagesThisWeek', (SELECT count(*) FROM messages WHERE created_at > now() - interval '7 days'),
    'storageBytes', (SELECT coalesce(sum(storage_bytes + reserved_bytes), 0) FROM usage), 'databaseBytes', pg_database_size(current_database()),
    'plans', (SELECT coalesce(json_object_agg(k, n), '{}') FROM (SELECT tier || ':' || state AS k, count(*) AS n FROM entitlements GROUP BY 1) p),
    'health', (SELECT row_to_json(h) FROM authz.health() h),
    'failures', (SELECT coalesce(json_agg(f), '[]') FROM (SELECT kind, failure_class AS reason, count(*) FROM outbox_jobs WHERE state = 'failed' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20) f),
    'refusedPayments', (SELECT count(*) FROM billing_events WHERE outcome = 'unknown' AND received_at > now() - interval '7 days'),
    -- Of the workspaces whose owners agreed to share these numbers. Together, not one by one.
    'measures', (SELECT json_build_object('workspaces', count(*), 'sent', coalesce(sum(m.sent), 0), 'decided', coalesce(sum(m.decided), 0), 'unanswered', coalesce(sum(m.unanswered), 0),
        'medianFirstDecisionHours', percentile_cont(0.5) WITHIN GROUP (ORDER BY m.first_decision_hours), 'medianHours', percentile_cont(0.5) WITHIN GROUP (ORDER BY m.median_hours),
        'returning', count(*) FILTER (WHERE m.review_weeks > 1))
      FROM workspaces w, authz.measure(w.id) m WHERE w.measures_shared))
$$;
CREATE FUNCTION authz.ops_workspaces(p_query text, p_after text) RETURNS TABLE (id uuid, name text, slug text, status text, tier text, state text, source text, "periodEnd" timestamptz, "graceUntil" timestamptz, "endedAt" timestamptz,
  seats bigint, "seatLimit" integer, "storageBytes" bigint, messages bigint, "lastActive" timestamptz, wanted text, "createdAt" timestamptz, "purgeAfter" timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT w.id, w.name, w.slug, w.status, e.tier, e.state, e.source, e.period_end, e.grace_until, e.ended_at,
    (SELECT count(*) FROM memberships m WHERE m.workspace_id = w.id AND m.status = 'active'), e.seat_limit, u.storage_bytes + u.reserved_bytes,
    (SELECT count(*) FROM messages m WHERE m.workspace_id = w.id), (SELECT max(m.created_at) FROM messages m WHERE m.workspace_id = w.id),
    (SELECT r.tier FROM plan_requests r WHERE r.workspace_id = w.id AND r.handled_at IS NULL ORDER BY r.created_at DESC LIMIT 1), w.created_at,
    (SELECT d.purge_after FROM deletions d WHERE d.workspace_id = w.id AND d.purged_at IS NULL)
  FROM workspaces w JOIN entitlements e ON e.workspace_id = w.id JOIN usage u ON u.workspace_id = w.id
  WHERE (p_query = '' OR w.name ILIKE '%' || p_query || '%' OR w.slug ILIKE '%' || p_query || '%' OR w.id::text = p_query) AND (p_after IS NULL OR w.slug > p_after)
  ORDER BY w.slug LIMIT 51
$$;
CREATE FUNCTION authz.ops_history() RETURNS TABLE (id uuid, at timestamptz, actor uuid, action text, workspace text, reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.created_at, a.actor_id, a.action, w.name, a.reason FROM audit_events a LEFT JOIN workspaces w ON w.id = a.workspace_id
  WHERE a.actor_kind = 'operator' ORDER BY a.created_at DESC LIMIT 50
$$;
-- Every one of these needs a person and a reason, and leaves both behind.
CREATE FUNCTION authz.ops_act(p_actor uuid, p_workspace uuid, p_action text, p_tier text, p_until timestamptz, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w workspaces;
BEGIN
  IF char_length(btrim(coalesce(p_reason, ''))) < 5 OR p_actor IS NULL THEN RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'TB400'; END IF;
  PERFORM 1 FROM entitlements WHERE workspace_id = p_workspace FOR UPDATE;
  SELECT * INTO w FROM workspaces WHERE id = p_workspace FOR UPDATE;
  IF p_action <> 'jobs.retry' AND w.id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  CASE p_action
    WHEN 'plan.grant' THEN
      IF p_until <= now() THEN RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'TB400'; END IF;
      PERFORM authz.set_plan(p_workspace, p_tier, CASE p_tier WHEN 'trial' THEN 'trialing' ELSE 'active' END, p_until, 'manual');
      UPDATE plan_requests SET handled_at = now() WHERE workspace_id = p_workspace AND handled_at IS NULL;
    WHEN 'workspace.suspend' THEN
      IF w.status NOT IN ('active', 'read_only') THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
      UPDATE workspaces SET status = 'suspended' WHERE id = p_workspace;
      PERFORM authz.notify_user(p_workspace, m.user_id, 'access') FROM memberships m WHERE m.workspace_id = p_workspace AND m.status = 'active';
    WHEN 'workspace.reopen' THEN
      IF w.status NOT IN ('suspended', 'deleting') THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
      DELETE FROM deletions WHERE workspace_id = p_workspace AND purged_at IS NULL;
      UPDATE workspaces SET status = (SELECT CASE WHEN state IN ('read_only', 'canceled') THEN 'read_only' ELSE 'active' END FROM entitlements WHERE workspace_id = p_workspace) WHERE id = p_workspace;
    WHEN 'workspace.close' THEN
      -- Thirty days in which the owner could still take everything along come first. Then the usual week to undo it.
      IF NOT EXISTS (SELECT 1 FROM entitlements WHERE workspace_id = p_workspace AND ended_at < now() - interval '30 days') THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
      INSERT INTO deletions (workspace_id, requested_by, purge_after) VALUES (p_workspace, p_actor, now() + interval '7 days')
        ON CONFLICT (workspace_id) DO UPDATE SET requested_by = excluded.requested_by, requested_at = now(), purge_after = excluded.purge_after, purged_at = NULL;
      UPDATE workspaces SET status = 'deleting' WHERE id = p_workspace;
      DELETE FROM outbox_jobs WHERE workspace_id = p_workspace AND state = 'queued';
      PERFORM authz.notify_user(p_workspace, m.user_id, 'access') FROM memberships m WHERE m.workspace_id = p_workspace AND m.status = 'active';
    WHEN 'jobs.retry' THEN
      -- What was sealed is gone once a job failed for good, so only work without a secret can be repeated.
      UPDATE outbox_jobs SET state = 'queued', attempts = 0, run_at = now(), finished_at = NULL, failure_class = NULL WHERE state = 'failed' AND queue IN ('maintenance', 'notify');
      PERFORM pg_notify('tb_job', '');
    ELSE RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'TB400';
  END CASE;
  PERFORM authz.note(p_workspace, 'operator', p_actor, p_action, btrim(p_reason), CASE WHEN p_action = 'plan.grant' THEN jsonb_build_object('tier', p_tier, 'until', p_until) END);
END $$;

REVOKE ALL ON FUNCTION authz.measure(uuid), authz.my_measure(), authz.set_plan(uuid, text, text, timestamptz, text), authz.note(uuid, text, uuid, text, text, jsonb),
  authz.apply_billing(text, text, text, timestamptz, uuid, text, timestamptz, text, text), authz.advance_plans(text), authz.ops_unlock(uuid, uuid, integer), authz.ops_unlocked(uuid, uuid),
  authz.ops_overview(), authz.ops_workspaces(text, text), authz.ops_history(), authz.ops_act(uuid, uuid, text, text, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.my_measure() TO app;
GRANT EXECUTE ON FUNCTION authz.advance_plans(text) TO worker;
GRANT UPDATE (measures_shared) ON workspaces TO app;
GRANT USAGE ON SCHEMA authz TO ops_reader;
GRANT EXECUTE ON FUNCTION authz.ops_unlock(uuid, uuid, integer), authz.ops_unlocked(uuid, uuid), authz.ops_overview(), authz.ops_workspaces(text, text), authz.ops_history(),
  authz.ops_act(uuid, uuid, text, text, timestamptz, text),
  -- The chat's own login can't change a plan, so messages of the payment provider come in through this one.
  authz.apply_billing(text, text, text, timestamptz, uuid, text, timestamptz, text, text) TO ops_reader;
