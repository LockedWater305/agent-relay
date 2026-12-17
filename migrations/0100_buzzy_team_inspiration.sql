-- Private, reviewed Talk excerpts. Not read by any public share or discovery route.
-- One row per selected saved message keeps source deletion enforceable by FKs.
CREATE TABLE buzzy_team_inspiration_parts (
  item_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0 AND position < 8),
  part_count INTEGER NOT NULL CHECK (part_count BETWEEN 1 AND 8),
  team_owner_user_id TEXT NOT NULL,
  source_session_id TEXT NOT NULL REFERENCES buzzy_sessions(id) ON DELETE CASCADE,
  source_message_id BIGINT NOT NULL REFERENCES buzzy_chat_messages(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  message_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (team_owner_user_id, item_id, position),
  CHECK (position < part_count)
);
CREATE INDEX buzzy_team_inspiration_team_live
  ON buzzy_team_inspiration_parts (team_owner_user_id, created_at DESC, item_id)
  WHERE revoked_at IS NULL;
CREATE INDEX buzzy_team_inspiration_source_session
  ON buzzy_team_inspiration_parts (source_session_id);
CREATE INDEX buzzy_team_inspiration_source_message
  ON buzzy_team_inspiration_parts (source_message_id);
