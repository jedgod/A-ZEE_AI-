-- 052: a third video job kind, image_to_video: a photo the account uploaded (input_url) is animated by the prompt.
ALTER TABLE media_jobs DROP CONSTRAINT IF EXISTS media_jobs_kind_check;
ALTER TABLE media_jobs ADD CONSTRAINT media_jobs_kind_check CHECK (kind IN ('create_video', 'edit_video', 'image_to_video'));
