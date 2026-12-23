-- What somebody shows of themselves to one workspace: a picture and their time zone. A status has its columns already.

ALTER TABLE memberships ADD COLUMN time_zone text CHECK (char_length(time_zone) BETWEEN 1 AND 64);
GRANT UPDATE (time_zone) ON memberships TO app;

CREATE TABLE avatars (
  workspace_id uuid NOT NULL,
  user_id uuid NOT NULL,
  -- Changes with the picture, so an address always shows the same one.
  version text NOT NULL CHECK (char_length(version) BETWEEN 8 AND 40),
  -- A small square WebP picture made by the server.
  body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 60000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES memberships (workspace_id, user_id) ON DELETE CASCADE
);
ALTER TABLE avatars ENABLE ROW LEVEL SECURITY;
CREATE POLICY see_colleagues ON avatars FOR SELECT TO app USING (workspace_id = (SELECT authz.workspace_id()) AND (SELECT authz.my_role()) IS NOT NULL);
CREATE POLICY own_picture ON avatars FOR ALL TO app
  USING (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL)
  WITH CHECK (workspace_id = (SELECT authz.workspace_id()) AND user_id = (SELECT authz.user_id()) AND (SELECT authz.my_role()) IS NOT NULL);
GRANT SELECT, INSERT, UPDATE, DELETE ON avatars TO app;

-- Until now the choice of what to be notified about changed nothing. Whole channels are something to choose, not to start with.
ALTER TABLE room_members ALTER COLUMN notify SET DEFAULT 'mentions';
UPDATE room_members SET notify = 'mentions' WHERE notify = 'all';
