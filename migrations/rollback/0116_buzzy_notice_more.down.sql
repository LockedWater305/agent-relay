-- Rollback of 0116: a waiting idea of one of the new sorts goes, because the code before it can't read
-- one. What was answered about them stays in buzzy_notice_said, so a no is still a no afterwards.
DO $$ BEGIN
  -- Run once more after 0113 was taken back too: there is nothing left to clear.
  IF to_regclass('buzzy_notice_ideas') IS NOT NULL THEN
    DELETE FROM buzzy_notice_ideas WHERE sort IN ('web', 'web_found', 'draft');
  END IF;
END $$;
ALTER TABLE IF EXISTS buzzy_notice_ideas DROP CONSTRAINT IF EXISTS buzzy_notice_ideas_sort_check;
ALTER TABLE IF EXISTS buzzy_notice_ideas ADD CONSTRAINT buzzy_notice_ideas_sort_check CHECK (sort IN ('offer', 'look', 'found'));
ALTER TABLE IF EXISTS buzzy_notice_ideas DROP COLUMN IF EXISTS says;
ALTER TABLE IF EXISTS buzzy_notice DROP COLUMN IF EXISTS searched_at;
