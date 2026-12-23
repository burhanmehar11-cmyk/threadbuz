-- What a conversation keeps besides its messages: notes that several people write, tasks and links.

CREATE TABLE notes (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 100000),
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (authz.word_index(title || ' ' || body)) STORED,
  UNIQUE (workspace_id, room_id, id),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, created_by) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES memberships (workspace_id, user_id)
);
CREATE INDEX notes_creator ON notes (workspace_id, created_by);
CREATE INDEX notes_editor ON notes (workspace_id, updated_by);

-- What a note said before. Changes that one person makes within ten minutes are one step.
CREATE TABLE note_versions (
  note_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  revision integer NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  author_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (note_id, revision),
  FOREIGN KEY (workspace_id, room_id, note_id) REFERENCES notes (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, author_id) REFERENCES memberships (workspace_id, user_id)
);
CREATE INDEX note_versions_note ON note_versions (workspace_id, room_id, note_id);
CREATE INDEX note_versions_author ON note_versions (workspace_id, author_id);

CREATE TABLE tasks (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  -- The name of the list it stands in. Empty for the first one.
  list text NOT NULL DEFAULT '' CHECK (char_length(list) <= 60),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500),
  owner_id uuid,
  due_on date,
  message_id uuid,
  done_at timestamptz,
  done_by uuid,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (authz.word_index(title || ' ' || list)) STORED,
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, owner_id) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, done_by) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES memberships (workspace_id, user_id),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE SET NULL (message_id)
);
CREATE INDEX tasks_room ON tasks (workspace_id, room_id, message_id);
CREATE INDEX tasks_owner ON tasks (workspace_id, owner_id);
CREATE INDEX tasks_done_by ON tasks (workspace_id, done_by);
CREATE INDEX tasks_creator ON tasks (workspace_id, created_by);

CREATE TABLE bookmarks (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  url text NOT NULL CHECK (url ~ '^https?://' AND char_length(url) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, created_by) REFERENCES memberships (workspace_id, user_id)
);
CREATE INDEX bookmarks_room ON bookmarks (workspace_id, room_id);
CREATE INDEX bookmarks_creator ON bookmarks (workspace_id, created_by);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notes', 'note_versions', 'tasks', 'bookmarks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY read_%1$s ON %1$I FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()))', t);
  END LOOP;
  -- Whoever may write in a conversation may write here.
  FOREACH t IN ARRAY ARRAY['notes', 'tasks', 'bookmarks'] LOOP
    EXECUTE format('CREATE POLICY add_%1$s ON %1$I FOR INSERT TO app WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND created_by = (SELECT authz.user_id()) AND room_id IN (SELECT authz.postable_rooms()))', t);
    EXECUTE format('CREATE POLICY change_%1$s ON %1$I FOR UPDATE TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms())) WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()))', t);
    EXECUTE format('CREATE POLICY drop_%1$s ON %1$I FOR DELETE TO app USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()))', t);
  END LOOP;
END $$;
GRANT SELECT, DELETE ON notes, tasks, bookmarks TO app;
GRANT SELECT ON note_versions TO app;
GRANT INSERT (id, workspace_id, room_id, title, body, created_by, updated_by), UPDATE (title, body, revision, updated_by, updated_at) ON notes TO app;
GRANT INSERT (id, workspace_id, room_id, list, title, owner_id, due_on, message_id, created_by), UPDATE (list, title, owner_id, due_on, done_at, done_by) ON tasks TO app;
GRANT INSERT (id, workspace_id, room_id, title, url, created_by), UPDATE (title, url) ON bookmarks TO app;

CREATE FUNCTION authz.keep_note_version() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v note_versions%ROWTYPE;
BEGIN
  SELECT * INTO v FROM note_versions WHERE note_id = NEW.id ORDER BY revision DESC LIMIT 1;
  IF v.author_id = NEW.updated_by AND v.started_at > now() - interval '10 minutes' AND v.revision > 1 THEN
    UPDATE note_versions SET revision = NEW.revision, title = NEW.title, body = NEW.body, created_at = now() WHERE note_id = NEW.id AND revision = v.revision;
  ELSE
    INSERT INTO note_versions (note_id, workspace_id, room_id, revision, title, body, author_id) VALUES (NEW.id, NEW.workspace_id, NEW.room_id, NEW.revision, NEW.title, NEW.body, NEW.updated_by);
  END IF;
  DELETE FROM note_versions WHERE note_id = NEW.id AND revision IN (SELECT revision FROM note_versions WHERE note_id = NEW.id ORDER BY revision DESC OFFSET 100);
  RETURN NULL;
END $$;
CREATE TRIGGER keep_version AFTER INSERT OR UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION authz.keep_note_version();

-- A task belongs to somebody who can see it.
CREATE FUNCTION authz.check_task_owner() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.owner_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM memberships m JOIN rooms r ON r.workspace_id = m.workspace_id WHERE m.workspace_id = NEW.workspace_id AND m.user_id = NEW.owner_id AND m.status = 'active' AND r.id = NEW.room_id
    AND (r.kind = 'public' OR EXISTS (SELECT 1 FROM room_members rm WHERE rm.room_id = r.id AND rm.user_id = NEW.owner_id))) THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'TB404'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_owner BEFORE INSERT OR UPDATE OF owner_id ON tasks FOR EACH ROW EXECUTE FUNCTION authz.check_task_owner();
CREATE FUNCTION authz.free_tasks() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE tasks t SET owner_id = NULL FROM rooms r WHERE r.id = t.room_id AND t.workspace_id = OLD.workspace_id AND t.owner_id = OLD.user_id AND t.done_at IS NULL
    AND (TG_TABLE_NAME = 'memberships' OR (t.room_id = (to_jsonb(OLD)->>'room_id')::uuid AND r.kind <> 'public'));
  RETURN NULL;
END $$;
CREATE TRIGGER free_tasks AFTER DELETE ON room_members FOR EACH ROW EXECUTE FUNCTION authz.free_tasks();
CREATE TRIGGER free_tasks AFTER UPDATE OF status ON memberships FOR EACH ROW WHEN (NEW.status = 'removed' AND OLD.status <> 'removed') EXECUTE FUNCTION authz.free_tasks();

CREATE FUNCTION authz.tell_content(p_room uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT authz.notify_user(authz.workspace_id(), rm.user_id, 'content:' || p_room) FROM room_members rm WHERE rm.room_id = p_room AND p_room IN (SELECT authz.readable_rooms())
$$;
REVOKE ALL ON FUNCTION authz.keep_note_version(), authz.check_task_owner(), authz.free_tasks(), authz.tell_content(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.tell_content(uuid) TO app;
