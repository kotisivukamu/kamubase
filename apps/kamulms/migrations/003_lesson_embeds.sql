-- A lesson's video may be a YouTube or Vimeo video instead of an uploaded
-- file (video_key): the provider, its video id and, for an unlisted Vimeo
-- video, its hash. Never the pasted link or embed code. At most one of the
-- two is set; the app clears the other.
ALTER TABLE lessons ADD COLUMN embed_provider TEXT CHECK (embed_provider IN ('youtube', 'vimeo'));
ALTER TABLE lessons ADD COLUMN embed_id TEXT;
ALTER TABLE lessons ADD COLUMN embed_hash TEXT;
