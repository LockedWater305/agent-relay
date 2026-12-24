-- 0111: each Idea Board has its own Share: By link, My business, The world.
-- docs/decisions/one-board-is-shared-on-its-own-yes.md, src/lib/buzzy/boardShare.ts.
--
-- Additive. Nothing saved is changed or removed.
--
-- A link (0064) now also remembers which mode its yes was given in. Every link made before
-- this was made in Open, so 'open' is the truth about it, and it does not start working in
-- Advocate by itself: that takes a new yes.
--   made_in    the mode the yes was given in
--   paused_at  Lockdown stopped it; it stays off until a new yes, also after Lockdown
--   yes_at     when the yes that counts now was given (empty on older links: created_at)
ALTER TABLE buzzy_page_shares ADD COLUMN IF NOT EXISTS made_in TEXT NOT NULL DEFAULT 'open'
  CHECK (made_in IN ('advocate', 'open'));
ALTER TABLE buzzy_page_shares ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;
ALTER TABLE buzzy_page_shares ADD COLUMN IF NOT EXISTS yes_at TIMESTAMPTZ;

-- One board shared with the owner's team ('business') or with everyone signed in ('world').
-- Like a link it holds a COPY made at the yes: words only, never files. Stopping it empties
-- the copy. One live row per person, board and audience.
CREATE TABLE IF NOT EXISTS buzzy_board_shares (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  board_id    TEXT NOT NULL,
  audience    TEXT NOT NULL CHECK (audience IN ('business', 'world')),
  title       TEXT NOT NULL DEFAULT '',
  -- The same shape as buzzy_page_shares.snapshot (pageShare.ts PageSnapshot); '{}' once stopped.
  snapshot    JSONB NOT NULL,
  bytes       INTEGER NOT NULL DEFAULT 0,
  made_in     TEXT NOT NULL CHECK (made_in IN ('advocate', 'open')),
  yes_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  paused_at   TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS buzzy_board_shares_live
  ON buzzy_board_shares (user_id, board_id, audience) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS buzzy_board_shares_listed
  ON buzzy_board_shares (audience, updated_at DESC) WHERE revoked_at IS NULL AND paused_at IS NULL;
