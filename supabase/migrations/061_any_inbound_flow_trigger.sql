-- Permit repeatable flows that start on a first inbound customer message
-- and again after the prior conversation has been closed.
ALTER TABLE flows DROP CONSTRAINT IF EXISTS flows_trigger_type_check;
ALTER TABLE flows
  ADD CONSTRAINT flows_trigger_type_check
  CHECK (
    trigger_type IN (
      'keyword',
      'first_inbound_message',
      'any_inbound_message',
      'manual'
    )
  );
