ALTER TABLE support_messages
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN edited_at TIMESTAMPTZ,
  ADD COLUMN deleted_at TIMESTAMPTZ;

CREATE INDEX idx_support_messages_history ON support_messages(user_id, created_at DESC, id DESC);
CREATE INDEX idx_support_messages_changes ON support_messages(user_id, updated_at, id);

CREATE FUNCTION support_message_touch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- A ordem de publicação das mudanças da conversa deve acompanhar o cursor.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.user_id::text, 0));
  NEW.updated_at := clock_timestamp();
  IF TG_OP = 'UPDATE' THEN
    IF NEW.deleted_at IS NOT NULL THEN
      NEW.deleted_at := NEW.updated_at;
    ELSE
      NEW.edited_at := NEW.updated_at;
    END IF;
  ELSE
    NEW.created_at := NEW.updated_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER support_message_insert_time
  BEFORE INSERT ON support_messages
  FOR EACH ROW EXECUTE FUNCTION support_message_touch();

CREATE TRIGGER support_message_change_time
  BEFORE UPDATE OF body, deleted_at ON support_messages
  FOR EACH ROW EXECUTE FUNCTION support_message_touch();
