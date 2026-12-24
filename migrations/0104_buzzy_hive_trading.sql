-- 0104 — trading between installs, which happens in the Hive, and the list of what BeeZilla may do
-- without asking (src/lib/buzzy/hive/, src/lib/buzzy/approvals.ts).
--
-- PRACTICE ONLY. Every account has a practice Hive of its own, filled with made-up installs, and
-- the honey in it is made up. Nothing here points at the Honey wallet (ar_wallet), and the two
-- CHECK (made_up) lines below refuse a row that claims to be anything else.
--
-- Who is who stays on the server: user_id, install ids and a skill's own id are never in an answer
-- about somebody else. Every need, offer and trade has its own user number and install number,
-- drawn at random when it is made, so two of them have nothing in common that says so.

CREATE TABLE IF NOT EXISTS buzzy_approvals (
  user_id      TEXT NOT NULL,
  category     TEXT NOT NULL,                     -- the ids in approvals.ts
  answer       TEXT NOT NULL DEFAULT 'ask' CHECK (answer IN ('ask', 'general', 'dont_ask', 'never')),
  limit_honey  INTEGER CHECK (limit_honey IS NULL OR limit_honey >= 0),   -- a month
  limit_count  INTEGER CHECK (limit_count IS NULL OR limit_count >= 0),   -- a month
  used_month   DATE,                              -- the month the two counts below are about
  used_honey   INTEGER NOT NULL DEFAULT 0 CHECK (used_honey >= 0),
  used_count   INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  decided_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, category)
);

CREATE TABLE IF NOT EXISTS buzzy_hive_installs (
  id         TEXT PRIMARY KEY,                    -- never leaves the server
  user_id    TEXT NOT NULL,                       -- for a made-up install: the account whose practice Hive it is in
  hive       TEXT NOT NULL,                       -- which Hive: 'practice:<user_id>'
  kind       TEXT NOT NULL CHECK (kind IN ('person', 'made_up')),
  seat       INTEGER,                             -- a made-up install's place in its Hive, so none is made twice
  skills     JSONB NOT NULL DEFAULT '[]'::jsonb,  -- a made-up install's skills, prices and records
  moved_at   TIMESTAMPTZ,                         -- when its practice Hive was last moved on
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_installs_person_idx ON buzzy_hive_installs (hive, user_id) WHERE kind = 'person';
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_installs_seat_idx ON buzzy_hive_installs (hive, seat) WHERE kind = 'made_up';
CREATE INDEX IF NOT EXISTS buzzy_hive_installs_hive_idx ON buzzy_hive_installs (hive, kind);
CREATE INDEX IF NOT EXISTS buzzy_hive_installs_user_idx ON buzzy_hive_installs (user_id);

-- What someone is looking for (need) and what someone is good at (skill). Fixed fields only: there
-- is no column a person's own words could go into.
CREATE TABLE IF NOT EXISTS buzzy_hive_posts (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  hive           TEXT NOT NULL,
  install_id     TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('need', 'skill')),
  skill          TEXT NOT NULL,                   -- an id from the catalogue (hive/catalogue.ts)
  user_number    TEXT NOT NULL,
  install_number TEXT NOT NULL,
  amount         INTEGER NOT NULL DEFAULT 1 CHECK (amount BETWEEN 1 AND 50),
  days           INTEGER NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 30),
  pay            TEXT NOT NULL DEFAULT 'either' CHECK (pay IN ('either', 'free', 'honey')),
  max_honey      INTEGER CHECK (max_honey IS NULL OR max_honey >= 0),
  matters        TEXT NOT NULL DEFAULT 'best' CHECK (matters IN ('best', 'time', 'honey')),  -- never shown to others
  honey          INTEGER NOT NULL DEFAULT 0 CHECK (honey >= 0),   -- a skill's price for one piece
  delivered      INTEGER NOT NULL DEFAULT 0 CHECK (delivered >= 0),
  stars_sum      INTEGER NOT NULL DEFAULT 0 CHECK (stars_sum >= 0),
  stars_count    INTEGER NOT NULL DEFAULT 0 CHECK (stars_count >= 0),
  state          TEXT NOT NULL DEFAULT 'asking' CHECK (state IN ('asking', 'open', 'closed', 'stopped', 'ended')),
  slot           SMALLINT,                        -- which of an install's few places it takes while it is up
  shown_at       TIMESTAMPTZ,                     -- a random moment after it was approved
  ends_at        TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Only so many at once, and one skill of a kind, also when two windows ask together.
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_posts_slot_idx ON buzzy_hive_posts (install_id, kind, slot) WHERE state IN ('asking', 'open');
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_posts_skill_idx ON buzzy_hive_posts (install_id, skill) WHERE kind = 'skill' AND state IN ('asking', 'open');
CREATE INDEX IF NOT EXISTS buzzy_hive_posts_open_idx ON buzzy_hive_posts (hive, kind, state, skill);
CREATE INDEX IF NOT EXISTS buzzy_hive_posts_install_idx ON buzzy_hive_posts (install_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS buzzy_hive_posts_user_idx ON buzzy_hive_posts (user_id);

CREATE TABLE IF NOT EXISTS buzzy_hive_offers (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,                   -- the account of the one who made it
  hive           TEXT NOT NULL,
  need_id        TEXT REFERENCES buzzy_hive_posts(id) ON DELETE CASCADE,   -- NULL: found by a one-time look
  skill_id       TEXT REFERENCES buzzy_hive_posts(id) ON DELETE SET NULL,  -- the person's skill it came from
  from_install   TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  to_install     TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  skill          TEXT NOT NULL,
  user_number    TEXT NOT NULL,
  install_number TEXT NOT NULL,
  amount         INTEGER NOT NULL DEFAULT 1 CHECK (amount BETWEEN 1 AND 50),
  honey          INTEGER NOT NULL DEFAULT 0 CHECK (honey >= 0),            -- for the whole job
  days           INTEGER NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 30),
  record         JSONB,                           -- ranges only, as shown; NULL: new, or it would stand out
  state          TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'yes', 'no', 'gone')),
  auto           BOOLEAN NOT NULL DEFAULT FALSE,
  shown_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_offers_once_idx ON buzzy_hive_offers (need_id, from_install) WHERE need_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS buzzy_hive_offers_to_idx ON buzzy_hive_offers (to_install, state);
CREATE INDEX IF NOT EXISTS buzzy_hive_offers_from_idx ON buzzy_hive_offers (from_install, state);
CREATE INDEX IF NOT EXISTS buzzy_hive_offers_skill_idx ON buzzy_hive_offers (skill_id) WHERE skill_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS buzzy_hive_offers_user_idx ON buzzy_hive_offers (user_id);

CREATE TABLE IF NOT EXISTS buzzy_hive_trades (
  id                    TEXT PRIMARY KEY,
  hive                  TEXT NOT NULL,
  from_user_id          TEXT NOT NULL,            -- who does the work
  to_user_id            TEXT NOT NULL,            -- who gets it
  seller_install        TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  buyer_install         TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  offer_id              TEXT NOT NULL REFERENCES buzzy_hive_offers(id) ON DELETE CASCADE,
  need_id               TEXT REFERENCES buzzy_hive_posts(id) ON DELETE CASCADE,
  skill_id              TEXT REFERENCES buzzy_hive_posts(id) ON DELETE SET NULL,
  skill                 TEXT NOT NULL,
  amount                INTEGER NOT NULL DEFAULT 1,
  days                  INTEGER NOT NULL DEFAULT 7,
  honey                 INTEGER NOT NULL CHECK (honey >= 0),
  maker_honey           INTEGER NOT NULL CHECK (maker_honey >= 0),
  bee_honey             INTEGER NOT NULL CHECK (bee_honey >= 0),
  buyer_user_number     TEXT NOT NULL,
  buyer_install_number  TEXT NOT NULL,
  seller_user_number    TEXT NOT NULL,
  seller_install_number TEXT NOT NULL,
  state                 TEXT NOT NULL DEFAULT 'agreeing'
                        CHECK (state IN ('agreeing', 'making', 'delivered', 'done', 'returned', 'called_off')),
  delivery              JSONB,
  why                   TEXT,                     -- a fixed reason: why it was returned or called off
  stars                 INTEGER CHECK (stars IS NULL OR stars BETWEEN 1 AND 5),
  made_up               BOOLEAN NOT NULL DEFAULT TRUE CHECK (made_up),
  next_at               TIMESTAMPTZ NOT NULL DEFAULT now(),  -- when a made-up side takes its next step
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Every drop is accounted for: nothing is lost in rounding.
  CONSTRAINT buzzy_hive_trades_split_chk CHECK (maker_honey + bee_honey = honey),
  -- Nobody trades with themselves.
  CONSTRAINT buzzy_hive_trades_two_chk CHECK (seller_install <> buyer_install)
);
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_trades_offer_idx ON buzzy_hive_trades (offer_id);
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_trades_need_idx ON buzzy_hive_trades (need_id)
  WHERE need_id IS NOT NULL AND state NOT IN ('returned', 'called_off');
CREATE INDEX IF NOT EXISTS buzzy_hive_trades_seller_idx ON buzzy_hive_trades (seller_install, state);
CREATE INDEX IF NOT EXISTS buzzy_hive_trades_buyer_idx ON buzzy_hive_trades (buyer_install, state);
CREATE INDEX IF NOT EXISTS buzzy_hive_trades_hive_idx ON buzzy_hive_trades (hive, state);
CREATE INDEX IF NOT EXISTS buzzy_hive_trades_from_idx ON buzzy_hive_trades (from_user_id);
CREATE INDEX IF NOT EXISTS buzzy_hive_trades_to_idx ON buzzy_hive_trades (to_user_id);

-- One waiting question to the person, or the record of one that was answered.
CREATE TABLE IF NOT EXISTS buzzy_hive_asks (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  hive        TEXT NOT NULL,
  install_id  TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  subject     TEXT NOT NULL,                      -- one waiting ask for each thing: 'need:<id>', 'skill:<id>', 'trade:<id>', 'look:<id>'
  honey       INTEGER NOT NULL DEFAULT 0 CHECK (honey >= 0),
  skill       TEXT,
  need_id     TEXT REFERENCES buzzy_hive_posts(id) ON DELETE CASCADE,
  skill_id    TEXT REFERENCES buzzy_hive_posts(id) ON DELETE CASCADE,
  offer_id    TEXT REFERENCES buzzy_hive_offers(id) ON DELETE CASCADE,
  trade_id    TEXT REFERENCES buzzy_hive_trades(id) ON DELETE CASCADE,
  state       TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'yes', 'no', 'gone')),
  decided_by  TEXT CHECK (decided_by IS NULL OR decided_by IN ('person', 'approval')),
  later_until TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_asks_waiting_idx ON buzzy_hive_asks (install_id, subject) WHERE state = 'waiting';
CREATE INDEX IF NOT EXISTS buzzy_hive_asks_trade_idx ON buzzy_hive_asks (trade_id) WHERE trade_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS buzzy_hive_asks_user_idx ON buzzy_hive_asks (user_id, state, created_at);

-- Made-up honey: what an install has, and what is set aside for trades that are under way.
CREATE TABLE IF NOT EXISTS buzzy_hive_purses (
  install_id TEXT PRIMARY KEY REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  balance    INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  held       INTEGER NOT NULL DEFAULT 0 CHECK (held >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buzzy_hive_purses_user_idx ON buzzy_hive_purses (user_id);

-- Every change to a purse, in order. Lines are added and never changed.
CREATE TABLE IF NOT EXISTS buzzy_hive_honey (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL,
  install_id TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  trade_id   TEXT,
  delta      INTEGER NOT NULL CHECK (delta <> 0),
  after      INTEGER NOT NULL CHECK (after >= 0),
  why        TEXT NOT NULL CHECK (why IN ('start', 'set_aside', 'back', 'earned')),
  made_up    BOOLEAN NOT NULL DEFAULT TRUE CHECK (made_up),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A step that is tried twice moves honey once.
CREATE UNIQUE INDEX IF NOT EXISTS buzzy_hive_honey_once_idx ON buzzy_hive_honey (install_id, why, COALESCE(trade_id, ''));
CREATE INDEX IF NOT EXISTS buzzy_hive_honey_user_idx ON buzzy_hive_honey (user_id, id DESC);

-- What BeeZilla did under a general approval, told afterwards. Fixed sentences from words.ts.
CREATE TABLE IF NOT EXISTS buzzy_hive_notes (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL,
  install_id TEXT NOT NULL REFERENCES buzzy_hive_installs(id) ON DELETE CASCADE,
  line       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS buzzy_hive_notes_install_idx ON buzzy_hive_notes (install_id, id DESC);
CREATE INDEX IF NOT EXISTS buzzy_hive_notes_user_idx ON buzzy_hive_notes (user_id);
