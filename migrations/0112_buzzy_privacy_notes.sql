-- 0112: which privacy notes a person has been shown (src/lib/buzzy/privacyNotes.ts).
--
-- buzzy_privacy_notes_seen  one row per person and kind of note, so each kind comes up once. A kind
--                           is a way BeeZilla is set up ("google-key", "other-ai"), never a subject:
--                           nothing here can say what anyone wrote about.

CREATE TABLE IF NOT EXISTS buzzy_privacy_notes_seen (
  user_id  TEXT NOT NULL,
  kind     TEXT NOT NULL,
  shown_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
