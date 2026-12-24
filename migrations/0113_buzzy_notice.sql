-- 0113: what BeeZilla noticed in somebody's own work and hasn't asked about yet (src/lib/buzzy/notice.ts),
-- and which of a person's own flows is behind something they offer in the Hive (src/lib/buzzy/hive/madeWith.ts).
--
-- There is no profile here, and no column a person's words could go into. What was counted to get to an
-- idea is forgotten as soon as it is there: no totals, no scores, no conversation it came from.
-- Whether BeeZilla may look at all is one line in buzzy_approvals (0104): category 'look_through'.
--
-- buzzy_notice        when BeeZilla last looked, how many ideas came up that day, and until when the
--                     first question is put off.
-- buzzy_notice_ideas  the one idea that waits. The account is the key, so there is never a second.
-- buzzy_notice_said   a kind of work the person already answered about. A no stays, so it is final; a
--                     yes goes after 30 days.
-- buzzy_hive_made_with  a pointer, never a copy: the flow itself stays where it was.

CREATE TABLE IF NOT EXISTS buzzy_notice (
  user_id     TEXT PRIMARY KEY,
  looked_at   TIMESTAMPTZ,
  raised_on   DATE,
  raised      SMALLINT NOT NULL DEFAULT 0 CHECK (raised >= 0),
  later_until TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS buzzy_notice_ideas (
  user_id     TEXT PRIMARY KEY,
  id          TEXT NOT NULL UNIQUE,
  sort        TEXT NOT NULL CHECK (sort IN ('offer', 'look', 'found')),
  skill       TEXT NOT NULL,                      -- an id from the catalogue (hive/catalogue.ts)
  offer_id    TEXT REFERENCES buzzy_hive_offers(id) ON DELETE CASCADE,   -- 'found' only: the cheapest that came back
  later_until TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buzzy_notice_ideas_created_idx ON buzzy_notice_ideas (created_at);

CREATE TABLE IF NOT EXISTS buzzy_notice_said (
  user_id TEXT NOT NULL,
  skill   TEXT NOT NULL,
  answer  TEXT NOT NULL CHECK (answer IN ('yes', 'no')),
  said_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, skill)
);

CREATE TABLE IF NOT EXISTS buzzy_hive_made_with (
  skill_id   TEXT PRIMARY KEY REFERENCES buzzy_hive_posts(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  flow       TEXT NOT NULL,                       -- 'recipe:<id>' (buzzy_board_recipes) or 'flow:<id>' (buzzy_graphs)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buzzy_hive_made_with_user_idx ON buzzy_hive_made_with (user_id);
