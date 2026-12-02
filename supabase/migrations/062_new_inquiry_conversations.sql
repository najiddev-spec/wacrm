-- Let a contact start a fresh conversation from the bot's "New" quick
-- reply while preserving the previous repair thread as closed history.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS start_message_id TEXT;

DROP INDEX IF EXISTS public.idx_conversations_account_contact;

-- Keep the existing protection against duplicate active conversations,
-- while allowing multiple closed conversations for the same contact.
CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_active_account_contact
  ON public.conversations (account_id, contact_id)
  WHERE status <> 'closed';

CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_start_message
  ON public.conversations (account_id, start_message_id)
  WHERE start_message_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.start_new_inquiry_conversation(
  p_account_id UUID,
  p_user_id UUID,
  p_contact_id UUID,
  p_message_id TEXT
)
RETURNS TABLE (conversation_id UUID, created BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conversation_id UUID;
BEGIN
  -- Serialize repeat taps and concurrent inbound messages for this contact.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_account_id::TEXT || ':' || p_contact_id::TEXT, 0)
  );

  -- Webhook retries of the same Meta message must resolve to the same
  -- conversation rather than opening a second thread.
  SELECT c.id
    INTO v_conversation_id
    FROM public.conversations c
   WHERE c.account_id = p_account_id
     AND c.start_message_id = p_message_id
   LIMIT 1;

  IF v_conversation_id IS NOT NULL THEN
    RETURN QUERY SELECT v_conversation_id, FALSE;
    RETURN;
  END IF;

  UPDATE public.conversations
     SET status = 'closed', updated_at = NOW()
   WHERE account_id = p_account_id
     AND contact_id = p_contact_id
     AND status <> 'closed';

  BEGIN
    INSERT INTO public.conversations (
      account_id,
      user_id,
      contact_id,
      status,
      start_message_id
    ) VALUES (
      p_account_id,
      p_user_id,
      p_contact_id,
      'open',
      p_message_id
    )
    RETURNING id INTO v_conversation_id;
  EXCEPTION WHEN unique_violation THEN
    -- A regular inbound message can open the next thread concurrently.
    -- Reuse that winner instead of dropping this customer's button tap.
    SELECT c.id
      INTO v_conversation_id
      FROM public.conversations c
     WHERE c.account_id = p_account_id
       AND c.contact_id = p_contact_id
       AND c.status <> 'closed'
     ORDER BY c.created_at DESC
     LIMIT 1;

    IF v_conversation_id IS NULL THEN
      RAISE;
    END IF;

    RETURN QUERY SELECT v_conversation_id, FALSE;
    RETURN;
  END;

  RETURN QUERY SELECT v_conversation_id, TRUE;
END;
$$;

ALTER FUNCTION public.start_new_inquiry_conversation(UUID, UUID, UUID, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.start_new_inquiry_conversation(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_new_inquiry_conversation(UUID, UUID, UUID, TEXT)
  TO service_role;
