-- 0110 — setting up BeeZilla (src/lib/buzzy/setup.ts, docs/beezilla/SETUP.md).
--
-- buzzy_setup  one row per person who has started setup: the step they are on, the most BeeZilla
--              may spend on work between conversations (percent of their monthly AI use), and when
--              they finished or put it off. No row means they never started.
--
-- The privacy mode is NOT here. It stays in buzzy_privacy_mode, written only by setMode()
-- (src/lib/buzzy/openBoards.ts), so there is one answer to "which mode is this person in".
-- Nothing spends the background amount yet: it is a choice that is kept, not a budget in use.

CREATE TABLE IF NOT EXISTS buzzy_setup (
  user_id     TEXT PRIMARY KEY,
  step        TEXT NOT NULL DEFAULT 'what',
  level       SMALLINT CHECK (level IN (0, 3, 7, 10, 15, 20)),   -- NULL until they choose one
  level_at    TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  later_at    TIMESTAMPTZ,                                       -- they pressed Later
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
