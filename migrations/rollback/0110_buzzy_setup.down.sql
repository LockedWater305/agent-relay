-- Rollback of 0110: where each person was in setup and the background amount they chose are gone.
-- Their privacy mode and AI key live elsewhere and stay.
DROP TABLE IF EXISTS buzzy_setup;
