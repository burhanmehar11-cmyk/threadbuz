-- Search. Everything is compared in one folded form, so accents, vowel marks, letter case and the two ways of writing
-- Urdu and Arabic letters and digits make no difference.

CREATE FUNCTION authz.fold(p_text text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(
    regexp_replace(lower(normalize(p_text, NFKD)), '[\u0300-\u036F\u064B-\u065F\u0670\u0640\u200B-\u200F\uFE00-\uFE0F]', '', 'g'),
    'يىكه٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', 'ییکہ01234567890123456789')
$$;
-- The words of a text, each once. An emoji is a word of its own.
CREATE FUNCTION authz.words(p_text text) RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT coalesce(array_agg(DISTINCT left(word, 100)), '{}') FROM regexp_split_to_table(
    regexp_replace(authz.fold(p_text), '([\u2600-\u27BF\U0001F000-\U0001FAFF])', ' \1 ', 'g'),
    '[\u0001-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u00BF\u00D7\u00F7\u060C\u061B\u061E\u061F\u066A-\u066D\u06D4\u2000-\u25FF\u2800-\u2BFF\u2E00-\u2E7F\u3000-\u303F]+') AS word
  WHERE word <> ''
$$;
CREATE FUNCTION authz.word_index(p_text text) RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT array_to_tsvector(authz.words(p_text))
$$;
-- All words of all terms, each also as the beginning of a longer one. Null when there is no word at all.
CREATE FUNCTION authz.word_query(p_terms text[]) RETURNS tsquery LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT string_agg('''' || word || ''':*', ' & ')::tsquery FROM unnest(authz.words(array_to_string(p_terms, ' '))) AS word
$$;

ALTER TABLE messages ADD COLUMN search tsvector GENERATED ALWAYS AS (authz.word_index(body)) STORED;
CREATE INDEX messages_search ON messages USING gin (search) WHERE deleted_at IS NULL;

-- Row security would keep the index from being used, so the rule that decides who reads what is written out here. Only
-- ids leave this function. The texts are read like any other message.
CREATE FUNCTION authz.find_messages(p_terms text[], p_room uuid, p_sender uuid, p_since timestamptz, p_until timestamptz, p_before uuid, p_limit int)
RETURNS SETOF uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_query tsquery := authz.word_query(p_terms);
  -- "v2.1", "#design" and quoted phrases also have to stand there as they were written.
  v_exact text[] := ARRAY(SELECT authz.fold(term) FROM unnest(p_terms) AS term WHERE ARRAY[authz.fold(term)] <> authz.words(term));
BEGIN
  IF v_query IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT m.id FROM messages m
    WHERE m.workspace_id = authz.workspace_id() AND m.room_id IN (SELECT authz.readable_rooms()) AND m.deleted_at IS NULL AND m.search @@ v_query
      AND (p_room IS NULL OR m.room_id = p_room) AND (p_sender IS NULL OR (m.sender_id = p_sender AND m.kind = 'user'))
      AND (p_since IS NULL OR m.created_at >= p_since) AND (p_until IS NULL OR m.created_at < p_until)
      AND (p_before IS NULL OR m.id < p_before)
      AND NOT EXISTS (SELECT 1 FROM unnest(v_exact) AS term WHERE position(term IN authz.fold(m.body)) = 0)
    ORDER BY m.id DESC LIMIT least(p_limit, 100);
END $$;

REVOKE ALL ON FUNCTION authz.fold(text), authz.words(text), authz.word_index(text), authz.word_query(text[]),
  authz.find_messages(text[], uuid, uuid, timestamptz, timestamptz, uuid, int) FROM PUBLIC;
-- Whoever writes a message computes its index.
GRANT EXECUTE ON FUNCTION authz.fold(text), authz.words(text), authz.word_index(text) TO app, worker, review_portal;
GRANT EXECUTE ON FUNCTION authz.word_query(text[]), authz.find_messages(text[], uuid, uuid, timestamptz, timestamptz, uuid, int) TO app;
