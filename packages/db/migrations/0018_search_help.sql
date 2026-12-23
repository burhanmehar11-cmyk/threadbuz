-- A short answer from what a search found. Off in every workspace until an owner or admin switches it on, and capped per month.
ALTER TABLE workspaces ADD COLUMN assist_enabled boolean NOT NULL DEFAULT false;
GRANT UPDATE (assist_enabled) ON workspaces TO app;

-- Counts and costs only. Neither a question nor an answer is ever kept, so a deleted message can't live on in one.
CREATE TABLE assist_months (
  workspace_id uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  month date NOT NULL,
  requests integer NOT NULL DEFAULT 0,
  characters bigint NOT NULL DEFAULT 0,
  -- In millionths of a dollar.
  cost bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (workspace_id, month)
);
ALTER TABLE assist_months ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_assist ON assist_months FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IN ('owner', 'admin'));
GRANT SELECT ON assist_months TO app;

-- Taken before anything is sent, in one statement, so requests at the same moment can't share the last of it.
CREATE FUNCTION authz.take_assist(p_characters integer, p_cost bigint, p_limit bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF authz.my_role() IS NULL OR NOT EXISTS (SELECT 1 FROM workspaces WHERE id = authz.workspace_id() AND assist_enabled AND status = 'active') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF p_characters < 0 OR p_cost < 0 OR p_characters > p_limit THEN RETURN false; END IF;
  INSERT INTO assist_months AS a (workspace_id, month, requests, characters, cost) VALUES (authz.workspace_id(), date_trunc('month', now() AT TIME ZONE 'UTC')::date, 1, p_characters, p_cost)
    ON CONFLICT (workspace_id, month) DO UPDATE SET requests = a.requests + 1, characters = a.characters + p_characters, cost = a.cost + p_cost WHERE a.characters + p_characters <= p_limit;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION authz.take_assist(integer, bigint, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.take_assist(integer, bigint, bigint) TO app;
