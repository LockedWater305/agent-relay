-- Rollback of 0112: BeeZilla forgets which notes it has shown, so each kind may come up once more.
DROP TABLE IF EXISTS buzzy_privacy_notes_seen;
