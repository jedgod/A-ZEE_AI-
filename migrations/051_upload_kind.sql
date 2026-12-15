-- 051: uploads now cover photos as well as video clips. `kind` keeps their per-account limits separate, so a few
-- photos waiting to be used never block a clip (or the other way round). Existing rows are all clips.
ALTER TABLE video_uploads ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'video' CHECK (kind IN ('video', 'photo'));
