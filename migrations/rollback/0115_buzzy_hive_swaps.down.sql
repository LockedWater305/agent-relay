-- Rollback of 0115: swaps and asking for less go. A swap that is under way ends first, with each side
-- keeping its own: without these columns it would read as free work for one of the two.
UPDATE buzzy_hive_trades SET state = 'returned', why = 'stopped', updated_at = now() WHERE give_skill IS NOT NULL AND state IN ('making', 'delivered');
UPDATE buzzy_hive_trades SET state = 'called_off', why = 'stopped', updated_at = now() WHERE give_skill IS NOT NULL AND state = 'agreeing';
UPDATE buzzy_hive_offers SET state = 'gone', updated_at = now() WHERE give_skill IS NOT NULL AND state = 'waiting';
UPDATE buzzy_hive_posts SET state = 'stopped', updated_at = now() WHERE swap = 'only' AND state IN ('asking', 'open');
DELETE FROM buzzy_hive_asks WHERE state = 'waiting' AND (category = 'hive_swap' OR subject LIKE 'counter:%');
DELETE FROM buzzy_approvals WHERE category = 'hive_swap';
ALTER TABLE buzzy_hive_trades DROP COLUMN IF EXISTS both_in_at, DROP COLUMN IF EXISTS agreed_at, DROP COLUMN IF EXISTS give_stars,
  DROP COLUMN IF EXISTS buyer_half, DROP COLUMN IF EXISTS seller_half, DROP COLUMN IF EXISTS give_skill_id, DROP COLUMN IF EXISTS give_record,
  DROP COLUMN IF EXISTS give_days, DROP COLUMN IF EXISTS give_amount, DROP COLUMN IF EXISTS give_skill;
ALTER TABLE buzzy_hive_offers DROP COLUMN IF EXISTS counter_at, DROP COLUMN IF EXISTS counter_to, DROP COLUMN IF EXISTS counter_state,
  DROP COLUMN IF EXISTS give_worth, DROP COLUMN IF EXISTS give_skill_id, DROP COLUMN IF EXISTS give_record, DROP COLUMN IF EXISTS give_days,
  DROP COLUMN IF EXISTS give_amount, DROP COLUMN IF EXISTS give_skill;
ALTER TABLE buzzy_hive_posts DROP COLUMN IF EXISTS swap_ok, DROP COLUMN IF EXISTS give_skill, DROP COLUMN IF EXISTS swap;
