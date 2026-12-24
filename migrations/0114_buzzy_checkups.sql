-- 0114: the last checkup (src/lib/buzzy/checkup.ts).
--
-- buzzy_checkups  one row per person. What it found is kept as kinds and ids and nothing else: no name,
--                 no word of what was written, and never a key. The page looks the rest up again, so a
--                 thing that was fixed is gone at the next look. A row is over after 30 days: it isn't
--                 read any more, and the next check of anybody's deletes it.

CREATE TABLE IF NOT EXISTS buzzy_checkups (
  user_id    TEXT PRIMARY KEY,
  checked_at TIMESTAMPTZ,                          -- NULL: a day was taken, but no check finished yet
  daily_at   TIMESTAMPTZ,                          -- when BeeZilla last took its turn of the day
  by_itself  BOOLEAN NOT NULL DEFAULT false,       -- with a standing yes, not a press
  tell       BOOLEAN NOT NULL DEFAULT false,       -- "do it and tell me afterwards"
  seen_at    TIMESTAMPTZ,                          -- when the person had the result in front of them
  found      JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{ "kind": "links", "ids": ["..."] }]
  unread     JSONB NOT NULL DEFAULT '[]'::jsonb    -- the kinds that couldn't be read
);
CREATE INDEX IF NOT EXISTS buzzy_checkups_age_idx ON buzzy_checkups ((COALESCE(checked_at, daily_at)));
