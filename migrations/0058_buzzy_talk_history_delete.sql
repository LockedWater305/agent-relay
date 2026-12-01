-- Conversation deletion owns the transcript and turn log, not project files,
-- papers or job-scoped memory. Include the owner in both foreign keys so that
-- old inconsistent rows cannot be deleted on behalf of a different owner.
CREATE UNIQUE INDEX IF NOT EXISTS idx_buzzy_sessions_id_owner
  ON buzzy_sessions (id, user_id);

-- Existing legacy orphan rows are retained. New writes with a non-null
-- session must belong to an existing owned session. This serializes inserts
-- against deletion, so a previously admitted turn cannot resurrect history.
ALTER TABLE buzzy_chat_messages ADD CONSTRAINT buzzy_chat_messages_owned_session
  FOREIGN KEY (session_id, user_id) REFERENCES buzzy_sessions (id, user_id)
  ON DELETE CASCADE NOT VALID;
ALTER TABLE buzzy_turn_log ADD CONSTRAINT buzzy_turn_log_owned_session
  FOREIGN KEY (session_id, user_id) REFERENCES buzzy_sessions (id, user_id)
  ON DELETE CASCADE NOT VALID;
