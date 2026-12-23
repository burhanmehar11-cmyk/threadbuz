-- Reactions, pins, saved messages, mentions, followed threads and the inbox.
-- Everything here hangs on a message of the same room, so a foreign key can never join two rooms.

------------------------------------------------------------------ tables

CREATE TABLE reactions (
  -- Ordered by time. The inbox knows a new reaction by it.
  id uuid NOT NULL UNIQUE,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  emoji text NOT NULL CHECK (char_length(emoji) BETWEEN 1 AND 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, emoji, user_id),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);

CREATE INDEX reactions_by_person ON reactions (user_id);

CREATE TABLE pins (
  message_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  pinned_by uuid NOT NULL,
  pinned_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, pinned_by) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX pins_by_room ON pins (room_id, pinned_at DESC);
CREATE INDEX pins_by_person ON pins (pinned_by);

-- Private to whoever saved it. The others in the conversation don't learn of it.
CREATE TABLE saved_messages (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  room_id uuid NOT NULL,
  message_id uuid NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  PRIMARY KEY (user_id, message_id),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX saved_messages_list ON saved_messages (workspace_id, user_id, saved_at DESC);
CREATE INDEX saved_messages_by_message ON saved_messages (message_id);

-- Who a message names. Without a person it names everyone in the conversation.
CREATE TABLE mentions (
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  message_id uuid NOT NULL,
  user_id uuid,
  -- The name as it was written. People change theirs, the text stays.
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  UNIQUE NULLS NOT DISTINCT (message_id, user_id),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX mentions_by_person ON mentions (user_id, room_id);

-- Who hears about replies to a message, and how far they have read them.
CREATE TABLE thread_members (
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  root_id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- False once somebody asked for silence. The row stays, or the next reply would add them again.
  following boolean NOT NULL DEFAULT true,
  last_read_seq bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (root_id, user_id),
  FOREIGN KEY (workspace_id, room_id, root_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
CREATE INDEX thread_members_by_user ON thread_members (workspace_id, user_id) WHERE following;
CREATE TRIGGER guard_read_position BEFORE UPDATE OF last_read_seq ON thread_members
  FOR EACH ROW EXECUTE FUNCTION authz.guard_read_position();

-- What a person should look at. It holds identifiers only: the words are read from the message, with today's permissions.
CREATE TABLE inbox (
  -- The event: a message or a reaction. One event is one entry per person at most. Ordered by time.
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  room_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('mention', 'reply', 'reaction', 'decision')),
  message_id uuid NOT NULL,
  root_id uuid,
  -- Position of the message. Reading that far settles the entry.
  seq bigint NOT NULL,
  -- Nobody for a decision, because a client has no account.
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  cleared_at timestamptz,
  -- What belongs together in the list: all replies of a thread, all reactions to a message.
  subject uuid NOT NULL GENERATED ALWAYS AS (CASE type WHEN 'reply' THEN root_id ELSE message_id END) STORED,
  PRIMARY KEY (user_id, id),
  FOREIGN KEY (workspace_id, room_id, message_id) REFERENCES messages (workspace_id, room_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE,
  CHECK (type NOT IN ('reply', 'decision') OR root_id IS NOT NULL)
);
CREATE INDEX inbox_list ON inbox (workspace_id, user_id, id DESC) WHERE cleared_at IS NULL;
CREATE INDEX inbox_unread ON inbox (user_id, room_id) WHERE read_at IS NULL AND cleared_at IS NULL;
CREATE INDEX inbox_by_message ON inbox (message_id);
CREATE UNIQUE INDEX inbox_reactions ON inbox (user_id, message_id, actor_id) WHERE type = 'reaction';

-- Threads from before this version, with nothing new in them.
INSERT INTO thread_members (workspace_id, room_id, root_id, user_id, last_read_seq)
  SELECT DISTINCT m.workspace_id, m.room_id, coalesce(m.root_id, m.id), m.sender_id, r.head_seq
  FROM messages m JOIN rooms r ON r.id = m.room_id JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = m.sender_id
  WHERE m.kind = 'user' AND (m.root_id IS NOT NULL OR m.reply_count > 0);

------------------------------------------------------------------ telling people

-- Whoever starts a thread, writes in it or is named in it hears about further replies, unless they asked for silence.
-- Only what comes from here on is new to them.
CREATE FUNCTION authz.follow_thread(p_root uuid, p_people uuid[], p_read_to bigint) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO thread_members (workspace_id, room_id, root_id, user_id, last_read_seq)
    SELECT m.workspace_id, m.room_id, m.id, rm.user_id, p_read_to FROM messages m JOIN room_members rm ON rm.room_id = m.room_id
    WHERE m.id = p_root AND rm.user_id = ANY (p_people) ORDER BY rm.user_id
    ON CONFLICT DO NOTHING
$$;

-- Records whom a message names, and puts it into the inbox of everyone it concerns. Called in the transaction that wrote or
-- edited it, by its author. An edit tells those it newly names. For those it no longer names it is an ordinary reply again, or nothing.
CREATE FUNCTION authz.tell_people(p_message uuid, p_people uuid[], p_labels text[], p_everyone boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE m messages%ROWTYPE;
BEGIN
  SELECT * INTO m FROM messages WHERE workspace_id = authz.workspace_id() AND id = p_message;
  IF m.id IS NULL OR m.sender_id <> authz.user_id() OR m.kind <> 'user' OR m.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = 'TB403';
  END IF;

  DELETE FROM mentions WHERE message_id = m.id;
  INSERT INTO mentions (workspace_id, room_id, message_id, user_id, label)
    SELECT m.workspace_id, m.room_id, m.id, s.user_id, p.label
    FROM unnest(p_people, p_labels) AS p (user_id, label) JOIN memberships s ON s.workspace_id = m.workspace_id AND s.user_id = p.user_id
    UNION ALL SELECT m.workspace_id, m.room_id, m.id, NULL, 'channel' WHERE p_everyone;

  IF m.root_id IS NOT NULL THEN
    IF m.revision = 1 THEN
      INSERT INTO thread_members (workspace_id, room_id, root_id, user_id, last_read_seq)
        VALUES (m.workspace_id, m.room_id, m.root_id, m.sender_id, m.created_seq)
        ON CONFLICT (root_id, user_id) DO UPDATE SET following = true, last_read_seq = excluded.last_read_seq;
    END IF;
    PERFORM authz.follow_thread(m.root_id, ARRAY(
      SELECT sender_id FROM messages WHERE id = m.root_id AND kind = 'user'
      UNION SELECT user_id FROM mentions WHERE message_id IN (m.id, m.root_id) AND user_id IS NOT NULL), m.created_seq - 1);
  END IF;

  IF m.revision > 1 AND NOT p_everyone THEN
    UPDATE inbox i SET type = 'reply' WHERE i.id = m.id AND i.type = 'mention' AND i.user_id <> ALL (p_people)
      AND EXISTS (SELECT 1 FROM thread_members t WHERE t.root_id = m.root_id AND t.user_id = i.user_id AND t.following);
    DELETE FROM inbox i WHERE i.id = m.id AND i.type = 'mention' AND i.user_id <> ALL (p_people);
  END IF;
  INSERT INTO inbox (id, user_id, workspace_id, room_id, type, message_id, root_id, seq, actor_id)
    SELECT m.id, a.user_id, m.workspace_id, m.room_id, a.type, m.id, m.root_id, m.created_seq, m.sender_id
    FROM (
      SELECT rm.user_id, CASE WHEN p_everyone OR rm.user_id = ANY (p_people) THEN 'mention' ELSE 'reply' END AS type
      FROM room_members rm JOIN memberships s ON s.workspace_id = rm.workspace_id AND s.user_id = rm.user_id AND s.status = 'active'
      WHERE rm.room_id = m.room_id AND rm.user_id <> m.sender_id
    ) a
    WHERE a.type = 'mention' OR (m.root_id IS NOT NULL AND m.revision = 1
      AND EXISTS (SELECT 1 FROM thread_members t WHERE t.root_id = m.root_id AND t.user_id = a.user_id AND t.following))
    ON CONFLICT (user_id, id) DO UPDATE SET type = excluded.type, read_at = NULL, cleared_at = NULL WHERE inbox.type <> excluded.type;
END $$;

-- Somebody can be named before they are in the conversation. What named them lately waits for them when they arrive.
CREATE FUNCTION authz.tell_newcomer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE m messages%ROWTYPE;
BEGIN
  FOR m IN SELECT x.* FROM mentions n JOIN messages x ON x.id = n.message_id
    WHERE n.user_id = NEW.user_id AND n.room_id = NEW.room_id AND x.sender_id <> NEW.user_id AND x.created_at > now() - interval '7 days' ORDER BY x.id
  LOOP
    IF m.root_id IS NOT NULL THEN PERFORM authz.follow_thread(m.root_id, ARRAY[NEW.user_id], m.created_seq - 1); END IF;
    INSERT INTO inbox (id, user_id, workspace_id, room_id, type, message_id, root_id, seq, actor_id)
      VALUES (m.id, NEW.user_id, m.workspace_id, m.room_id, 'mention', m.id, m.root_id, m.created_seq, m.sender_id) ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER tell_newcomer AFTER INSERT ON room_members FOR EACH ROW EXECUTE FUNCTION authz.tell_newcomer();

-- The author of a message hears about reactions to it, once per person. Taking the last one back takes that back too.
CREATE FUNCTION authz.tell_reaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO inbox (id, user_id, workspace_id, room_id, type, message_id, root_id, seq, actor_id)
      SELECT NEW.id, m.sender_id, m.workspace_id, m.room_id, 'reaction', m.id, m.root_id, m.created_seq, NEW.user_id
      FROM messages m JOIN room_members rm ON rm.room_id = m.room_id AND rm.user_id = m.sender_id
      WHERE m.id = NEW.message_id AND m.kind = 'user' AND m.sender_id <> NEW.user_id
      ON CONFLICT (user_id, message_id, actor_id) WHERE type = 'reaction' DO NOTHING;
  ELSE
    DELETE FROM inbox WHERE type = 'reaction' AND message_id = OLD.message_id AND actor_id = OLD.user_id
      AND NOT EXISTS (SELECT 1 FROM reactions WHERE message_id = OLD.message_id AND user_id = OLD.user_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tell_reaction AFTER INSERT OR DELETE ON reactions FOR EACH ROW EXECUTE FUNCTION authz.tell_reaction();

-- A client's decision reaches whoever is responsible for the request, and everyone in the thread it appears in.
CREATE FUNCTION authz.tell_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_owner uuid;
BEGIN
  SELECT d.owner_id INTO v_owner FROM decisions x JOIN deliverables d ON d.id = x.deliverable_id WHERE x.message_id = NEW.id;
  IF v_owner IS NULL OR NEW.root_id IS NULL THEN RETURN NULL; END IF;
  PERFORM authz.follow_thread(NEW.root_id, ARRAY(SELECT v_owner UNION SELECT sender_id FROM messages WHERE id = NEW.root_id AND kind = 'user'), NEW.created_seq - 1);
  INSERT INTO inbox (id, user_id, workspace_id, room_id, type, message_id, root_id, seq)
    SELECT NEW.id, rm.user_id, NEW.workspace_id, NEW.room_id, 'decision', NEW.id, NEW.root_id, NEW.created_seq
    FROM room_members rm JOIN memberships s ON s.workspace_id = rm.workspace_id AND s.user_id = rm.user_id AND s.status = 'active'
    WHERE rm.room_id = NEW.room_id AND (rm.user_id = v_owner
      OR EXISTS (SELECT 1 FROM thread_members t WHERE t.root_id = NEW.root_id AND t.user_id = rm.user_id AND t.following));
  RETURN NULL;
END $$;
CREATE TRIGGER tell_decision AFTER INSERT ON messages FOR EACH ROW WHEN (NEW.kind = 'system') EXECUTE FUNCTION authz.tell_decision();

-- A deleted message leaves a marker and nothing else: no reaction, no pin, no copy in anybody's lists. Its replies stay.
CREATE FUNCTION authz.forget_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM reactions WHERE message_id = NEW.id;
  DELETE FROM pins WHERE message_id = NEW.id;
  DELETE FROM saved_messages WHERE message_id = NEW.id;
  DELETE FROM mentions WHERE message_id = NEW.id;
  DELETE FROM inbox WHERE message_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER forget_message AFTER UPDATE OF deleted_at ON messages
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION authz.forget_message();

-- Old entries go, read or not. The messages stay.
CREATE FUNCTION authz.expire_inbox(p_days integer) RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH gone AS (DELETE FROM inbox WHERE created_at < now() - make_interval(days => greatest(p_days, 1)) RETURNING 1) SELECT count(*) FROM gone
$$;

------------------------------------------------------------------ row security

ALTER TABLE reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE thread_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox ENABLE ROW LEVEL SECURITY;

CREATE POLICY read_reactions ON reactions FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY react ON reactions FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.postable_rooms()));
CREATE POLICY take_back ON reactions FOR DELETE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.postable_rooms()));

CREATE POLICY read_pins ON pins FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY pin ON pins FOR INSERT TO app
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND pinned_by = (SELECT authz.user_id()) AND room_id IN (SELECT authz.postable_rooms()));
CREATE POLICY unpin ON pins FOR DELETE TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.postable_rooms()));

-- A person's own lists, as far as they may still read the conversation.
CREATE POLICY own_saved ON saved_messages FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY own_threads ON thread_members FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()));
CREATE POLICY own_inbox ON inbox FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND room_id IN (SELECT authz.readable_rooms()))
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()));

CREATE POLICY read_mentions ON mentions FOR SELECT TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND room_id IN (SELECT authz.readable_rooms()));

------------------------------------------------------------------ grants

GRANT SELECT, INSERT, DELETE ON reactions, pins TO app;
GRANT SELECT, INSERT, DELETE ON saved_messages TO app;
GRANT UPDATE (saved_at, done_at) ON saved_messages TO app;
GRANT SELECT, INSERT ON thread_members TO app;
GRANT UPDATE (following, last_read_seq) ON thread_members TO app;
-- Entries come from the functions above. A person can only settle their own.
GRANT SELECT ON inbox, mentions TO app;
GRANT UPDATE (read_at, cleared_at) ON inbox TO app;

REVOKE ALL ON FUNCTION
  authz.follow_thread(uuid, uuid[], bigint), authz.tell_people(uuid, uuid[], text[], boolean), authz.tell_newcomer(), authz.tell_reaction(),
  authz.tell_decision(), authz.forget_message(), authz.expire_inbox(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION authz.tell_people(uuid, uuid[], text[], boolean) TO app;
GRANT EXECUTE ON FUNCTION authz.expire_inbox(integer) TO worker;
