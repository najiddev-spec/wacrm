ALTER TABLE quick_replies
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS image_path text,
  ADD COLUMN IF NOT EXISTS image_name text;

ALTER TABLE quick_replies
  DROP CONSTRAINT IF EXISTS quick_replies_content_matches_kind;

ALTER TABLE quick_replies
  ADD CONSTRAINT quick_replies_content_matches_kind CHECK (
    (kind = 'text' AND (
      (content_text IS NOT NULL AND btrim(content_text) <> '')
      OR image_path IS NOT NULL
    ))
    OR (kind = 'interactive' AND interactive_payload IS NOT NULL AND image_path IS NULL)
  ) NOT VALID;
