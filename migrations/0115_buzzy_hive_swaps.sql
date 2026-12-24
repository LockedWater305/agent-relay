-- 0115 — work for work in the practice Hive, and asking for less once
-- (src/lib/buzzy/hive/swap.ts has the rules, swapDeals.ts and counter.ts carry them out).
--
-- Columns only, all empty for what is already there: a row without give_skill is what it always was.
-- A swap has no honey in it, and the CHECKs on give_skill hold that.

-- A need: may it be paid with work, and with which of this install's own skills. A skill: does its
-- owner also take work in return.
ALTER TABLE buzzy_hive_posts ADD COLUMN IF NOT EXISTS swap TEXT CHECK (swap IS NULL OR swap IN ('only', 'also'));
ALTER TABLE buzzy_hive_posts ADD COLUMN IF NOT EXISTS give_skill TEXT;          -- told only to the maker whose offer is taken
ALTER TABLE buzzy_hive_posts ADD COLUMN IF NOT EXISTS swap_ok BOOLEAN NOT NULL DEFAULT FALSE;

-- What the one who gets the offer would make in return, as shown to the maker after a yes.
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS give_skill TEXT CHECK (give_skill IS NULL OR honey = 0);
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS give_amount INTEGER CHECK (give_amount IS NULL OR give_amount BETWEEN 1 AND 50);
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS give_days INTEGER CHECK (give_days IS NULL OR give_days BETWEEN 1 AND 30);
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS give_record JSONB;
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS give_skill_id TEXT REFERENCES buzzy_hive_posts(id) ON DELETE SET NULL;
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS give_worth INTEGER CHECK (give_worth IS NULL OR give_worth >= 0);  -- at that person's own price, to compare with honey
-- One question for less, once for each offer.
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS counter_state TEXT CHECK (counter_state IS NULL OR counter_state IN ('asked', 'yes', 'no'));
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS counter_to INTEGER CHECK (counter_to IS NULL OR counter_to > 0);   -- honey for the whole job, or pieces in a swap
ALTER TABLE buzzy_hive_offers ADD COLUMN IF NOT EXISTS counter_at TIMESTAMPTZ;

-- A swap is one trade with two parts. seller_half is the part the seller makes, buyer_half the part
-- the buyer makes: 'making', 'in' (handed in, and nobody has it yet) or 'good' (the other one said so).
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS give_skill TEXT CHECK (give_skill IS NULL OR honey = 0);
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS give_amount INTEGER CHECK (give_amount IS NULL OR give_amount BETWEEN 1 AND 50);
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS give_days INTEGER CHECK (give_days IS NULL OR give_days BETWEEN 1 AND 30);
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS give_record JSONB;
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS give_skill_id TEXT REFERENCES buzzy_hive_posts(id) ON DELETE SET NULL;
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS seller_half TEXT CHECK (seller_half IS NULL OR seller_half IN ('making', 'in', 'good'));
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS buyer_half TEXT CHECK (buyer_half IS NULL OR buyer_half IN ('making', 'in', 'good'));
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS give_stars INTEGER CHECK (give_stars IS NULL OR give_stars BETWEEN 1 AND 5);
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS agreed_at TIMESTAMPTZ;   -- both said yes: handing in is counted from here
ALTER TABLE buzzy_hive_trades ADD COLUMN IF NOT EXISTS both_in_at TIMESTAMPTZ;  -- both parts are in: looking is counted from here

CREATE INDEX IF NOT EXISTS buzzy_hive_offers_give_idx ON buzzy_hive_offers (give_skill_id) WHERE give_skill_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS buzzy_hive_offers_counter_idx ON buzzy_hive_offers (hive) WHERE counter_state = 'asked';
CREATE INDEX IF NOT EXISTS buzzy_hive_trades_give_idx ON buzzy_hive_trades (give_skill_id) WHERE give_skill_id IS NOT NULL;
