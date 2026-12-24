-- Rolls back 0111. The older code reads links by the owner's mode alone, so a link that was
-- paused, or whose yes was given in Advocate, would work again as soon as its owner is in
-- Open: those are turned off and emptied first, the way Stop sharing does it.
UPDATE buzzy_page_shares SET revoked_at = now(), snapshot = '{}'::jsonb, bytes = 0
  WHERE revoked_at IS NULL AND (paused_at IS NOT NULL OR made_in <> 'open');
DROP INDEX IF EXISTS buzzy_board_shares_listed;
DROP INDEX IF EXISTS buzzy_board_shares_live;
DROP TABLE IF EXISTS buzzy_board_shares;
ALTER TABLE buzzy_page_shares DROP COLUMN IF EXISTS yes_at;
ALTER TABLE buzzy_page_shares DROP COLUMN IF EXISTS paused_at;
ALTER TABLE buzzy_page_shares DROP COLUMN IF EXISTS made_in;
