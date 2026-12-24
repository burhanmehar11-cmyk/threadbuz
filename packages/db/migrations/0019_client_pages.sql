-- One page for each client: what comes next, links, news, questions to answer, messages and the reviews that went to them.
-- It holds only what somebody put there for the client. Nothing of a conversation is ever connected to it. What the client
-- writes arrives as a line in one channel, and whoever reads that channel sees the page.

CREATE TABLE client_pages (
  project_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  -- Where answers arrive, and with it who of the team can see the page.
  room_id uuid NOT NULL,
  -- The row of a line needs a sender. Nobody can change it in their name.
  keeper_id uuid NOT NULL,
  welcome text NOT NULL DEFAULT '' CHECK (char_length(welcome) <= 2000),
  is_open boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, project_id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES projects (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, keeper_id) REFERENCES memberships (workspace_id, user_id)
);
CREATE INDEX client_pages_room ON client_pages (workspace_id, room_id);
CREATE INDEX client_pages_keeper ON client_pages (workspace_id, keeper_id);

-- A mailbox that may open the page. As with a review, the link alone opens nothing.
CREATE TABLE client_people (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  email text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  locator_digest bytea NOT NULL UNIQUE CHECK (octet_length(locator_digest) = 32),
  -- The link itself, encrypted by the server, to put it into a later letter.
  sealed bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  revoked_at timestamptz,
  UNIQUE (workspace_id, project_id, id),
  FOREIGN KEY (workspace_id, project_id) REFERENCES client_pages (workspace_id, project_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX client_people_live ON client_people (project_id, email) WHERE revoked_at IS NULL;

CREATE TABLE client_items (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  project_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('news', 'step', 'link', 'question', 'message')),
  -- One of the two wrote it.
  author_id uuid,
  person_id uuid,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  url text CHECK (char_length(url) <= 1000 AND url LIKE 'https://%'),
  due_on date,
  done_at timestamptz,
  answer text CHECK (char_length(answer) BETWEEN 1 AND 2000),
  answered_by uuid,
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((author_id IS NULL) <> (person_id IS NULL)),
  CHECK (person_id IS NULL OR kind = 'message'),
  CHECK ((kind = 'link') = (url IS NOT NULL)),
  CHECK (title <> '' OR kind = 'message' AND body <> ''),
  CHECK (kind = 'question' OR answer IS NULL),
  CHECK ((answer IS NULL) = (answered_by IS NULL) AND (answer IS NULL) = (answered_at IS NULL)),
  FOREIGN KEY (workspace_id, project_id) REFERENCES client_pages (workspace_id, project_id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, author_id) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, project_id, person_id) REFERENCES client_people (workspace_id, project_id, id),
  FOREIGN KEY (workspace_id, project_id, answered_by) REFERENCES client_people (workspace_id, project_id, id)
);
CREATE INDEX client_items_page ON client_items (workspace_id, project_id, created_at);
CREATE INDEX client_items_author ON client_items (workspace_id, author_id);
CREATE INDEX client_items_person ON client_items (workspace_id, project_id, person_id);
CREATE INDEX client_items_answered ON client_items (workspace_id, project_id, answered_by);

ALTER TABLE client_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_client_pages ON client_pages FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND NOT (SELECT authz.am_guest()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY read_client_people ON client_people FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND project_id IN (SELECT project_id FROM client_pages));
CREATE POLICY read_client_items ON client_items FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND project_id IN (SELECT project_id FROM client_pages));
GRANT SELECT ON client_pages, client_items TO app;
GRANT SELECT (id, workspace_id, project_id, email, created_at, seen_at, revoked_at) ON client_people TO app;

------------------------------------------------------------------ the team's side

-- A client with a page stays, also without a review.
CREATE OR REPLACE FUNCTION authz.drop_unused_project(p_project uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM projects p WHERE p.id = p_project AND NOT EXISTS (SELECT 1 FROM deliverables d WHERE d.workspace_id = p.workspace_id AND d.project_id = p.id)
    AND NOT EXISTS (SELECT 1 FROM client_pages c WHERE c.project_id = p.id);
  IF FOUND THEN PERFORM authz.notify_workspace(authz.workspace_id(), 'projects'); END IF;
END $$;

-- The same right as for a review, asked for the channel of the page. Taking something back is possible in any case, also
-- when the channel was archived or sharing was switched off.
CREATE FUNCTION authz.require_page(p_project uuid, p_shares boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_room uuid;
BEGIN
  SELECT c.room_id INTO v_room FROM client_pages c WHERE c.workspace_id = authz.workspace_id() AND c.project_id = p_project AND c.room_id IN (SELECT authz.readable_rooms()) FOR UPDATE;
  IF v_room IS NULL OR authz.am_guest() THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  IF NOT authz.may_share() THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  IF p_shares THEN PERFORM authz.require_sharing(v_room); END IF;
END $$;

CREATE FUNCTION authz.open_client_page(p_project uuid, p_label text, p_room uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM authz.require_sharing(p_room);
  PERFORM 1 FROM entitlements WHERE workspace_id = authz.workspace_id() FOR UPDATE;
  v_id := authz.open_project(p_project, p_label);
  INSERT INTO client_pages (project_id, workspace_id, room_id, keeper_id) VALUES (v_id, authz.workspace_id(), p_room, authz.user_id()) ON CONFLICT (project_id) DO NOTHING;
  -- There is one already. Whoever can't see it learns no more than that.
  IF NOT FOUND THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
  RETURN v_id;
END $$;

-- Null leaves something as it is.
CREATE FUNCTION authz.change_client_page(p_project uuid, p_welcome text, p_open boolean, p_room uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.require_page(p_project, p_room IS NULL AND (p_welcome IS NOT NULL OR p_open IS DISTINCT FROM false));
  IF p_room IS NOT NULL THEN PERFORM authz.require_sharing(p_room); END IF;
  UPDATE client_pages SET welcome = coalesce(p_welcome, welcome), is_open = coalesce(p_open, is_open), room_id = coalesce(p_room, room_id),
    keeper_id = CASE WHEN p_room IS NULL THEN keeper_id ELSE authz.user_id() END WHERE project_id = p_project;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

-- Adds something, or changes what the team wrote. A question that was answered stays as it was asked.
CREATE FUNCTION authz.save_client_item(p_project uuid, p_item uuid, p_kind text, p_title text, p_body text, p_url text, p_due date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE i client_items%ROWTYPE;
BEGIN
  PERFORM authz.require_page(p_project, true);
  SELECT * INTO i FROM client_items WHERE id = p_item;
  IF i.id IS NULL THEN
    IF (SELECT count(*) FROM client_items WHERE project_id = p_project) >= 1000 THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
    INSERT INTO client_items (id, workspace_id, project_id, kind, author_id, title, body, url, due_on) VALUES (p_item, authz.workspace_id(), p_project, p_kind, authz.user_id(), p_title, p_body, p_url, p_due);
  ELSIF i.project_id <> p_project OR i.kind <> p_kind OR i.author_id IS NULL THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404';
  ELSIF i.answer IS NOT NULL OR i.kind = 'message' THEN
    IF (i.title, i.body) IS DISTINCT FROM (p_title, p_body) THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  ELSE UPDATE client_items SET title = p_title, body = p_body, url = p_url, due_on = p_due WHERE id = p_item;
  END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

CREATE FUNCTION authz.tick_client_item(p_project uuid, p_item uuid, p_done boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.require_page(p_project, true);
  UPDATE client_items SET done_at = CASE WHEN p_done THEN coalesce(done_at, now()) END WHERE id = p_item AND project_id = p_project AND kind = 'step';
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

-- What a client wrote isn't the team's to take away.
CREATE FUNCTION authz.drop_client_item(p_project uuid, p_item uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.require_page(p_project, false);
  DELETE FROM client_items WHERE id = p_item AND project_id = p_project AND author_id IS NOT NULL AND answer IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

CREATE FUNCTION authz.add_client_person(p_project uuid, p_person uuid, p_email text, p_locator bytea, p_sealed bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.require_page(p_project, true);
  IF (SELECT count(*) FROM client_people WHERE project_id = p_project AND revoked_at IS NULL) >= 20 THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO client_people (id, workspace_id, project_id, email, locator_digest, sealed) VALUES (p_person, authz.workspace_id(), p_project, p_email, p_locator, p_sealed) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

CREATE FUNCTION authz.remove_client_person(p_project uuid, p_person uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM authz.require_page(p_project, false);
  UPDATE client_people SET revoked_at = now() WHERE id = p_person AND project_id = p_project AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  PERFORM authz.notify_workspace(authz.workspace_id(), 'projects');
END $$;

-- Whether somebody may see their page right now.
CREATE FUNCTION authz.client_may_enter(p_person uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM client_people c JOIN client_pages g ON g.project_id = c.project_id JOIN projects p ON p.id = c.project_id JOIN rooms r ON r.id = g.room_id JOIN workspaces w ON w.id = c.workspace_id
    WHERE c.id = p_person AND c.revoked_at IS NULL AND g.is_open AND p.archived_at IS NULL AND w.status IN ('active', 'read_only') AND w.sharing_enabled AND r.sharing_enabled)
$$;

-- What a letter to a client needs, read right before it is sent.
CREATE FUNCTION authz.client_letter(p_person uuid) RETURNS TABLE (email text, workspace text, client text, sealed bytea, may_enter boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.email, w.name, p.label, c.sealed, authz.client_may_enter(c.id) FROM client_people c JOIN projects p ON p.id = c.project_id JOIN workspaces w ON w.id = c.workspace_id
  WHERE c.id = p_person AND c.workspace_id = authz.workspace_id()
$$;

-- Whoever looks after the page hears that the client wrote, as long as they are still in the channel. What was written stays in the app.
CREATE FUNCTION authz.client_wrote_letter(p_project uuid) RETURNS TABLE (email text, workspace text, client text, room_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.email, w.name, p.label, g.room_id FROM client_pages g JOIN projects p ON p.id = g.project_id JOIN workspaces w ON w.id = g.workspace_id AND w.status IN ('active', 'read_only')
  JOIN memberships m ON m.workspace_id = g.workspace_id AND m.user_id = g.keeper_id AND m.status = 'active' JOIN room_members rm ON rm.room_id = g.room_id AND rm.user_id = g.keeper_id
  JOIN auth."user" u ON u.id = g.keeper_id WHERE g.project_id = p_project AND g.workspace_id = authz.workspace_id()
$$;

------------------------------------------------------------------ the client's side

CREATE OR REPLACE FUNCTION portal.find(p_locator bytea) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM review_grants WHERE locator_digest = p_locator UNION ALL SELECT id FROM client_people WHERE locator_digest = p_locator LIMIT 1
$$;

CREATE OR REPLACE FUNCTION portal.admit(p_locator bytea) RETURNS TABLE (grant_id uuid, letter text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_grant uuid; v_workspace uuid; v_email text; v_page boolean := false;
BEGIN
  SELECT g.id, g.workspace_id, v.reviewer_email INTO v_grant, v_workspace, v_email
    FROM review_grants g JOIN review_versions v ON v.id = g.version_id WHERE g.locator_digest = p_locator;
  IF v_grant IS NULL THEN
    SELECT c.id, c.workspace_id, c.email, true INTO v_grant, v_workspace, v_email, v_page FROM client_people c WHERE c.locator_digest = p_locator AND authz.client_may_enter(c.id);
  END IF;
  IF v_grant IS NULL THEN RETURN; END IF;
  IF authz.take('review-mail:' || encode(sha256(convert_to(v_email, 'UTF8')), 'hex'), 5, 3600) > 0 THEN RETURN; END IF;
  IF authz.take('review-mail:' || v_workspace, 300, 3600) > 0 THEN RETURN; END IF;
  IF authz.take('review-mail', 2000, 3600) > 0 THEN RETURN; END IF;
  RETURN QUERY SELECT v_grant, CASE WHEN v_page THEN 'client.code' WHEN authz.grant_state(v_grant) IN ('pending', 'approved', 'changes_requested') THEN 'review.code' ELSE 'review.closed' END;
END $$;

CREATE OR REPLACE FUNCTION portal.queue_letter(p_grant uuid, p_letter text, p_job uuid, p_sealed bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data, sealed)
    SELECT p_job, g.workspace_id, 'auth', p_letter, p_letter || ':' || p_job, json_build_object('grantId', g.id), p_sealed
    FROM review_grants g WHERE g.id = p_grant AND p_letter IN ('review.code', 'review.closed');
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data, sealed)
    SELECT p_job, c.workspace_id, 'auth', p_letter, p_letter || ':' || p_job, json_build_object('personId', c.id), p_sealed
    FROM client_people c WHERE c.id = p_grant AND p_letter = 'client.code'
$$;

-- The reviews that went to this very mailbox, the newest version of each.
CREATE FUNCTION authz.client_reviews(p_person uuid) RETURNS TABLE (grant_id uuid, locator_digest bytea, version_id uuid, title text, ordinal integer, state text, sent_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT x.* FROM (SELECT DISTINCT ON (v.deliverable_id) g.id, g.locator_digest, v.id AS version, v.title, v.ordinal, authz.grant_state(g.id) AS state, v.sent_at, v.expires_at
    FROM client_people c JOIN deliverables d ON d.workspace_id = c.workspace_id AND d.project_id = c.project_id
    JOIN review_versions v ON v.deliverable_id = d.id AND v.state <> 'draft' AND v.reviewer_email = c.email JOIN review_grants g ON g.version_id = v.id AND g.revoked_at IS NULL
    WHERE c.id = p_person ORDER BY v.deliverable_id, v.ordinal DESC) x
  WHERE x.state IN ('pending', 'approved', 'changes_requested') ORDER BY x.sent_at DESC LIMIT 100
$$;

-- All that a client may know. Of the team it names nobody, and of the other people at the client only who wrote something.
CREATE FUNCTION portal.client_page(p_person uuid, p_locator bytea) RETURNS TABLE (email text, page json)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c client_people%ROWTYPE;
BEGIN
  SELECT * INTO c FROM client_people WHERE id = p_person AND locator_digest = p_locator;
  IF c.id IS NULL THEN RETURN; END IF;
  IF NOT authz.client_may_enter(c.id) THEN RETURN QUERY SELECT c.email, NULL::json; RETURN; END IF;
  UPDATE client_people SET seen_at = now() WHERE id = c.id AND (seen_at IS NULL OR seen_at < now() - interval '5 minutes');
  RETURN QUERY SELECT c.email, json_build_object('workspace', w.name, 'client', p.label, 'welcome', g.welcome,
    'items', (SELECT coalesce(json_agg(json_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'body', i.body, 'url', i.url, 'dueOn', i.due_on, 'done', i.done_at IS NOT NULL, 'answer', i.answer, 'answeredAt', i.answered_at,
        'by', (SELECT x.email FROM client_people x WHERE x.id = coalesce(i.person_id, i.answered_by)), 'fromTeam', i.author_id IS NOT NULL, 'createdAt', i.created_at) ORDER BY i.created_at, i.id), '[]')
      FROM client_items i WHERE i.project_id = c.project_id),
    'reviews', (SELECT coalesce(json_agg(json_build_object('version', r.version_id, 'title', r.title, 'ordinal', r.ordinal, 'state', r.state, 'sentAt', r.sent_at, 'expiresAt', r.expires_at)), '[]') FROM authz.client_reviews(c.id) r))
    FROM client_pages g JOIN projects p ON p.id = g.project_id JOIN workspaces w ON w.id = g.workspace_id WHERE g.project_id = c.project_id;
END $$;

-- The same mailbox has proved itself, so the review opens without a second code. Everything else stays as it is for a review.
CREATE FUNCTION portal.client_review(p_person uuid, p_locator bytea, p_version uuid) RETURNS TABLE (grant_id uuid, locator_digest bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.grant_id, r.locator_digest FROM client_people c CROSS JOIN LATERAL authz.client_reviews(c.id) r
  WHERE c.id = p_person AND c.locator_digest = p_locator AND authz.client_may_enter(c.id) AND r.version_id = p_version
$$;

-- A message to the team, or the answer to a question. Both arrive as one line in the channel, once.
CREATE FUNCTION portal.client_write(p_person uuid, p_locator bytea, p_item uuid, p_answers boolean, p_text text, p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE c client_people%ROWTYPE; g client_pages%ROWTYPE; i client_items%ROWTYPE; v_label text; v_seq bigint;
BEGIN
  SELECT * INTO c FROM client_people WHERE id = p_person AND locator_digest = p_locator;
  IF c.id IS NULL OR NOT authz.client_may_enter(c.id) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  SELECT * INTO g FROM client_pages WHERE project_id = c.project_id FOR UPDATE;
  SELECT * INTO i FROM client_items WHERE id = p_item;
  IF p_answers THEN
    IF i.id IS NULL OR i.project_id <> c.project_id OR i.kind <> 'question' THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
    IF i.answered_by = c.id AND i.answer = p_text THEN RETURN; END IF;
    IF i.answer IS NOT NULL THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  ELSIF i.id IS NOT NULL THEN
    IF i.person_id = c.id AND i.body = p_text THEN RETURN; END IF;
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM workspaces w JOIN rooms r ON r.workspace_id = w.id WHERE w.id = g.workspace_id AND r.id = g.room_id AND w.status = 'active' AND r.archived_at IS NULL) THEN RAISE EXCEPTION 'workspace_unavailable' USING ERRCODE = 'TB409'; END IF;
  IF p_answers THEN UPDATE client_items SET answer = p_text, answered_by = c.id, answered_at = now() WHERE id = i.id;
  ELSE INSERT INTO client_items (id, workspace_id, project_id, kind, person_id, body) VALUES (p_item, c.workspace_id, c.project_id, 'message', c.id, p_text);
  END IF;
  SELECT label INTO v_label FROM projects WHERE id = c.project_id;
  v_seq := authz.append_event(g.workspace_id, g.room_id, 'message.created', p_message, NULL);
  INSERT INTO messages (id, workspace_id, room_id, sender_id, kind, client_message_id, request_digest, body, created_seq, updated_seq)
    VALUES (p_message, g.workspace_id, g.room_id, g.keeper_id, 'system', p_message, '\x00',
      CASE WHEN p_answers THEN format('%s answered “%s”: ', v_label, i.title) ELSE format('%s wrote on their page: ', v_label) END || p_text, v_seq, v_seq);
  INSERT INTO audit_events (id, workspace_id, actor_kind, actor_id, action, resource_type, resource_id, detail)
    VALUES (gen_random_uuid(), c.workspace_id, 'reviewer', c.id, CASE WHEN p_answers THEN 'client.answered' ELSE 'client.wrote' END, 'client', c.project_id::text, '{}');
  -- At most one letter an hour, however much they write.
  INSERT INTO outbox_jobs (id, workspace_id, queue, kind, dedupe_key, data)
    VALUES (gen_random_uuid(), c.workspace_id, 'notify', 'client.wrote', format('client.wrote:%s:%s', c.project_id, to_char(now(), 'YYYYMMDDHH24')), jsonb_build_object('projectId', c.project_id)) ON CONFLICT DO NOTHING;
  PERFORM authz.notify_workspace(g.workspace_id, 'projects');
END $$;

REVOKE ALL ON FUNCTION authz.require_page(uuid, boolean), authz.open_client_page(uuid, text, uuid), authz.change_client_page(uuid, text, boolean, uuid), authz.save_client_item(uuid, uuid, text, text, text, text, date), authz.tick_client_item(uuid, uuid, boolean),
  authz.drop_client_item(uuid, uuid), authz.add_client_person(uuid, uuid, text, bytea, bytea), authz.remove_client_person(uuid, uuid), authz.client_may_enter(uuid), authz.client_letter(uuid), authz.client_wrote_letter(uuid), authz.client_reviews(uuid),
  portal.client_page(uuid, bytea), portal.client_review(uuid, bytea, uuid), portal.client_write(uuid, bytea, uuid, boolean, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.require_page(uuid, boolean), authz.open_client_page(uuid, text, uuid), authz.change_client_page(uuid, text, boolean, uuid), authz.save_client_item(uuid, uuid, text, text, text, text, date), authz.tick_client_item(uuid, uuid, boolean),
  authz.drop_client_item(uuid, uuid), authz.add_client_person(uuid, uuid, text, bytea, bytea), authz.remove_client_person(uuid, uuid) TO app;
GRANT EXECUTE ON FUNCTION authz.client_letter(uuid), authz.client_wrote_letter(uuid) TO worker;
GRANT EXECUTE ON FUNCTION portal.client_page(uuid, bytea), portal.client_review(uuid, bytea, uuid), portal.client_write(uuid, bytea, uuid, boolean, text, uuid) TO review_portal;
