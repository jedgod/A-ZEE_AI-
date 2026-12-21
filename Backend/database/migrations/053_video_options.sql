-- 053: the length and resolution a user asked for on a video job. Recorded as requested; whether the video model
-- honours them depends on the model (see FAL_VIDEO_OPTIONS in lib/video-provider.ts).
ALTER TABLE media_jobs ADD COLUMN IF NOT EXISTS duration_seconds SMALLINT CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 1 AND 15);
ALTER TABLE media_jobs ADD COLUMN IF NOT EXISTS resolution TEXT CHECK (resolution IS NULL OR resolution IN ('480p', '720p', '1080p'));
