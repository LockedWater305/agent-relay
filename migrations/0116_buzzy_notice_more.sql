-- 0116: three more sorts of idea in buzzy_notice_ideas (0113), for src/lib/buzzy/notice.ts:
--   'web'        may BeeZilla search the web for faster ways to do something they often ask for?
--   'web_found'  what such a search brought back, when a standing yes covered it
--   'draft'      a recipe put together from the steps of their own finished pieces: keep it?
--
-- says         only for 'draft' (the ids of its steps, from the fixed list in hive/madeWith.ts) and for
--              'web_found' (titles and addresses from the web, never the person's words). It goes with
--              the idea: after an answer, in Lockdown, after a no, and what the web said after a day.
-- searched_at  when BeeZilla last searched the web on her own idea: once a day at most.
--
-- What was answered about these goes in buzzy_notice_said under 'web:<kind>' and 'draft:<kind>', so a no
-- to one sort of idea is not a no to another. No table is new, so deleting an account needs nothing new.

ALTER TABLE buzzy_notice_ideas DROP CONSTRAINT IF EXISTS buzzy_notice_ideas_sort_check;
ALTER TABLE buzzy_notice_ideas ADD CONSTRAINT buzzy_notice_ideas_sort_check
  CHECK (sort IN ('offer', 'look', 'found', 'web', 'web_found', 'draft'));
ALTER TABLE buzzy_notice_ideas ADD COLUMN IF NOT EXISTS says TEXT;
ALTER TABLE buzzy_notice ADD COLUMN IF NOT EXISTS searched_at TIMESTAMPTZ;
