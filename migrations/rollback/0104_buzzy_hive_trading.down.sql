-- Rollback of 0104: the practice Hive and the list of approvals go. Nothing else read them: the
-- honey in here was made up, and the Honey wallet was never touched.
DROP TABLE IF EXISTS buzzy_hive_notes;
DROP TABLE IF EXISTS buzzy_hive_honey;
DROP TABLE IF EXISTS buzzy_hive_purses;
DROP TABLE IF EXISTS buzzy_hive_asks;
DROP TABLE IF EXISTS buzzy_hive_trades;
DROP TABLE IF EXISTS buzzy_hive_offers;
DROP TABLE IF EXISTS buzzy_hive_posts;
DROP TABLE IF EXISTS buzzy_hive_installs;
DROP TABLE IF EXISTS buzzy_approvals;
