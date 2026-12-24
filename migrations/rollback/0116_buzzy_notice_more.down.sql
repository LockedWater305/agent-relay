-- Rollback of 0116: a waiting idea of one of the new sorts goes, because the code before it can't read
-- one. What was answered about them stays in buzzy_notice_said, so a no is still a no afterwards.
DELETE FROM buzzy_notice_ideas WHERE sort IN ('web', 'web_found', 'draft');
ALTER TABLE buzzy_notice_ideas DROP CONSTRAINT IF EXISTS buzzy_notice_ideas_sort_check;
ALTER TABLE buzzy_notice_ideas ADD CONSTRAINT buzzy_notice_ideas_sort_check CHECK (sort IN ('offer', 'look', 'found'));
ALTER TABLE buzzy_notice_ideas DROP COLUMN IF EXISTS says;
ALTER TABLE buzzy_notice DROP COLUMN IF EXISTS searched_at;
