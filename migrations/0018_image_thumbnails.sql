-- Optional preview metadata only; existing image rows and original URLs are unchanged.
ALTER TABLE images ADD COLUMN thumb_url TEXT;
ALTER TABLE images ADD COLUMN thumb_remote_key TEXT;
