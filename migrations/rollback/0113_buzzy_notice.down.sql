-- Rollback of 0113: BeeZilla forgets the idea that waits and which kinds of work were answered about.
-- The flows behind offers stay; only the note of which one it was goes. Whether BeeZilla may look
-- through somebody's work is in buzzy_approvals and stays there.
DROP TABLE IF EXISTS buzzy_hive_made_with;
DROP TABLE IF EXISTS buzzy_notice_said;
DROP TABLE IF EXISTS buzzy_notice_ideas;
DROP TABLE IF EXISTS buzzy_notice;
