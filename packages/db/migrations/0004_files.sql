-- Private pictures. Their bytes lie in a store under names nobody can guess. These tables say whose
-- they are, who may see them and how much of the plan's storage they take.

------------------------------------------------------------------ files

CREATE TABLE files (
  -- Ordered by time, so newest-first lists can page by it.
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  -- Chosen by the browser. Repeating an upload whose answer was lost finds the stored file.
  upload_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved', 'ready')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  -- Written down before anything is stored under them, so no byte can exist that no row knows about.
  object_key text NOT NULL UNIQUE,
  preview_key text UNIQUE,
  -- What it takes of the plan: the announced size while reserved, then picture and preview as stored.
  bytes bigint NOT NULL CHECK (bytes > 0),
  mime text CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  size bigint CHECK (size > 0),
  width integer CHECK (width > 0),
  height integer CHECK (height > 0),
  digest bytea CHECK (octet_length(digest) = 32),
  -- Of what was received, before it was cleaned. Tells a repeated upload from a different one.
  source_digest bytea CHECK (octet_length(source_digest) = 32),
  -- A file belongs to one message at most, so the link is part of the file.
  message_id uuid,
  position smallint CHECK (position >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- When it disappears by itself: an upload that never finished, or a file that was never sent.
  expires_at timestamptz,
  UNIQUE (workspace_id, room_id, id),
  UNIQUE (workspace_id, owner_id, upload_id),
  UNIQUE (message_id, position),
  FOREIGN KEY (workspace_id, room_id) REFERENCES rooms (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, owner_id) REFERENCES memberships (workspace_id, user_id),
  -- A message can only carry files of its own room.
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  CHECK (state = 'reserved' OR (mime, size, width, height, digest, source_digest) IS NOT NULL),
  CHECK (message_id IS NULL OR state = 'ready'),
  CHECK ((message_id IS NULL) = (position IS NULL)),
  CHECK ((message_id IS NULL) = (expires_at IS NOT NULL))
);
CREATE INDEX files_expiry ON files (expires_at) WHERE expires_at IS NOT NULL;
CREATE INDEX files_sent ON files (workspace_id, id) WHERE message_id IS NOT NULL;

-- Bytes that nothing refers to any more. The worker removes them from the store, then the row.
CREATE TABLE discarded_objects (
  key text PRIMARY KEY,
  discarded_at timestamptz NOT NULL DEFAULT now()
);

-- The store of a server without a disk that lasts. Nobody reads it directly.
CREATE TABLE stored_objects (
  key text PRIMARY KEY,
  body bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Pictures are compressed already.
ALTER TABLE stored_objects ALTER COLUMN body SET STORAGE EXTERNAL;

------------------------------------------------------------------ accounting

-- Usage is changed here and nowhere else, so it always equals the sum of the files, whatever added or removed one.
-- The usage row is the last thing a transaction locks.
CREATE FUNCTION authz.count_storage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_stored bigint := 0; v_reserved bigint := 0;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.state = 'reserved' THEN v_reserved := -OLD.bytes; ELSE v_stored := -OLD.bytes; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.state = 'reserved' THEN v_reserved := v_reserved + NEW.bytes; ELSE v_stored := v_stored + NEW.bytes; END IF;
  END IF;
  UPDATE usage SET storage_bytes = storage_bytes + v_stored, reserved_bytes = reserved_bytes + v_reserved, updated_at = now()
    WHERE workspace_id = coalesce(NEW.workspace_id, OLD.workspace_id);
  RETURN NULL;
END $$;
CREATE TRIGGER count_storage AFTER INSERT OR DELETE OR UPDATE OF state, bytes ON files
  FOR EACH ROW EXECUTE FUNCTION authz.count_storage();

-- However a file goes, its bytes go too.
CREATE FUNCTION authz.discard_file() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO discarded_objects (key)
    SELECT k.key FROM (SELECT object_key AS key FROM gone UNION ALL SELECT preview_key FROM gone) AS k WHERE k.key IS NOT NULL
    ON CONFLICT DO NOTHING;
  IF FOUND THEN
    INSERT INTO outbox_jobs (id, queue, kind, dedupe_key) VALUES (gen_random_uuid(), 'maintenance', 'files.purge', 'purge:' || gen_random_uuid());
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER discard_file AFTER DELETE ON files REFERENCING OLD TABLE AS gone
  FOR EACH STATEMENT EXECUTE FUNCTION authz.discard_file();

-- Sent once, by the person who uploaded it, and never moved to another message or given other bytes.
CREATE FUNCTION authz.guard_file() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.message_id IS NOT NULL AND (NEW.message_id, NEW.position) IS DISTINCT FROM (OLD.message_id, OLD.position) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
  END IF;
  IF OLD.message_id IS NULL AND NEW.message_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM messages WHERE id = NEW.message_id AND sender_id = NEW.owner_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;
  IF OLD.state = 'ready' AND (NEW.state, NEW.object_key, NEW.preview_key, NEW.digest) IS DISTINCT FROM (OLD.state, OLD.object_key, OLD.preview_key, OLD.digest) THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_file BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION authz.guard_file();

------------------------------------------------------------------ uploads

-- Refuses the change that was just made if it takes more than the plan has. Counting took the lock on the usage
-- row, so of several uploads for the last free space only as many pass as fit.
CREATE FUNCTION authz.check_storage(p_workspace uuid, p_server_limit bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (SELECT storage_bytes + reserved_bytes FROM usage WHERE workspace_id = p_workspace) >
     (SELECT storage_limit FROM entitlements WHERE workspace_id = p_workspace) THEN
    RAISE EXCEPTION 'storage_limit' USING ERRCODE = 'TB409';
  END IF;
  -- One small store can serve every workspace of a server.
  IF p_server_limit IS NOT NULL AND (SELECT sum(storage_bytes + reserved_bytes) FROM usage) > p_server_limit THEN
    RAISE EXCEPTION 'storage_full' USING ERRCODE = 'TB409';
  END IF;
END $$;

-- Takes the space before a byte arrives.
CREATE FUNCTION authz.reserve_file(p_file uuid, p_room uuid, p_upload uuid, p_name text, p_bytes bigint, p_object text, p_preview text, p_server_limit bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id();
BEGIN
  IF p_room NOT IN (SELECT authz.postable_rooms()) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403'; END IF;
  INSERT INTO files (id, workspace_id, room_id, owner_id, upload_id, name, bytes, object_key, preview_key, expires_at)
    VALUES (p_file, v_workspace, p_room, authz.user_id(), p_upload, p_name, p_bytes, p_object, p_preview, now() + interval '1 hour');
  PERFORM authz.check_storage(v_workspace, p_server_limit);
END $$;

-- Turns the reservation into a file. A cleaned picture can be larger than what arrived, so the limit counts again.
CREATE FUNCTION authz.finish_file(p_file uuid, p_name text, p_mime text, p_size bigint, p_preview_size bigint, p_width integer, p_height integer, p_digest bytea, p_source bytea, p_server_limit bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_workspace uuid := authz.workspace_id();
BEGIN
  UPDATE files SET state = 'ready', name = p_name, mime = p_mime, size = p_size, bytes = p_size + coalesce(p_preview_size, 0), width = p_width, height = p_height,
    digest = p_digest, source_digest = p_source, preview_key = CASE WHEN p_preview_size IS NULL THEN NULL ELSE preview_key END, expires_at = now() + interval '24 hours'
    WHERE id = p_file AND workspace_id = v_workspace AND owner_id = authz.user_id() AND state = 'reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  PERFORM authz.check_storage(v_workspace, p_server_limit);
END $$;

------------------------------------------------------------------ the store in the database
-- Whoever knows a name may read what it stands for. Names are 256 random bits and only leave the server's own code.
-- Bytes are taken only under a name that a row knows, so clearing up after a row never misses any.

CREATE FUNCTION authz.known_object(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM files WHERE object_key = p_key OR preview_key = p_key)
$$;
CREATE FUNCTION authz.store_object(p_key text, p_body bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT authz.known_object(p_key) THEN RAISE EXCEPTION 'conflict' USING ERRCODE = 'TB409'; END IF;
  INSERT INTO stored_objects (key, body) VALUES (p_key, p_body);
END $$;
CREATE FUNCTION authz.load_object(p_key text) RETURNS bytea
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT body FROM stored_objects WHERE key = p_key
$$;
CREATE FUNCTION authz.drop_object(p_key text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM stored_objects WHERE key = p_key
$$;

-- Uploads that never finished and pictures that were never sent.
CREATE FUNCTION authz.expire_files() RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH gone AS (DELETE FROM files WHERE expires_at < now() RETURNING 1) SELECT count(*) FROM gone
$$;

------------------------------------------------------------------ row security

ALTER TABLE files ENABLE ROW LEVEL SECURITY;
ALTER TABLE discarded_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE stored_objects ENABLE ROW LEVEL SECURITY;

-- A file is part of its conversation once it was sent. Until then only its owner can see it.
CREATE POLICY read_files ON files FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms())
    AND (message_id IS NOT NULL OR owner_id = (SELECT authz.user_id())));
CREATE POLICY send_files ON files FOR UPDATE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND owner_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.postable_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND owner_id = (SELECT authz.user_id()));
CREATE POLICY remove_files ON files FOR DELETE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND owner_id = (SELECT authz.user_id()));
CREATE POLICY purge ON discarded_objects FOR ALL TO worker USING (true) WITH CHECK (true);

GRANT SELECT, DELETE ON files TO app;
GRANT UPDATE (message_id, position, expires_at) ON files TO app;
GRANT SELECT, DELETE ON discarded_objects TO worker;

REVOKE ALL ON FUNCTION
  authz.count_storage(), authz.discard_file(), authz.guard_file(), authz.check_storage(uuid, bigint),
  authz.reserve_file(uuid, uuid, uuid, text, bigint, text, text, bigint),
  authz.finish_file(uuid, text, text, bigint, bigint, integer, integer, bytea, bytea, bigint),
  authz.known_object(text), authz.store_object(text, bytea), authz.load_object(text), authz.drop_object(text),
  authz.expire_files()
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  authz.reserve_file(uuid, uuid, uuid, text, bigint, text, text, bigint),
  authz.finish_file(uuid, text, text, bigint, bigint, integer, integer, bytea, bytea, bigint),
  authz.store_object(text, bytea), authz.load_object(text), authz.drop_object(text) TO app;
GRANT EXECUTE ON FUNCTION authz.drop_object(text), authz.expire_files() TO worker;
