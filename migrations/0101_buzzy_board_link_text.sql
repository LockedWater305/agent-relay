-- Dormant one-board, Link-only text pilot. No existing links or discovery rows migrate.
CREATE TABLE IF NOT EXISTS buzzy_board_link_text (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES buzzy_privacy_mode(user_id) ON DELETE CASCADE,
  board_id TEXT NOT NULL REFERENCES buzzy_sessions(id) ON DELETE CASCADE,
  capability_hash TEXT NOT NULL UNIQUE CHECK (length(capability_hash) = 64),
  privacy_mode TEXT NOT NULL CHECK (privacy_mode IN ('advocate', 'open')),
  privacy_updated_at TIMESTAMPTZ NOT NULL,
  snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'array' AND octet_length(snapshot::text) <= 96000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at_ms BIGINT NOT NULL,
  revoked_at TIMESTAMPTZ,
  FOREIGN KEY (owner_user_id, board_id)
    REFERENCES buzzy_whiteboards(user_id, session_id) ON DELETE CASCADE
);

-- There is no replace/update-on-share. Explicit owner revocation clears the snapshot
-- and preserves the review ID so that the same confirmation cannot mint another link.
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_board_link_text_live
  ON buzzy_board_link_text (owner_user_id, board_id) WHERE revoked_at IS NULL;
