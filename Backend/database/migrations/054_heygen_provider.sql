-- 054: HeyGen (avatar video, with Fish Audio voice) is a third engine for video jobs. Its video id is kept in provider_ref so the job can be polled.
ALTER TABLE media_jobs DROP CONSTRAINT IF EXISTS media_jobs_provider_check;
ALTER TABLE media_jobs ADD CONSTRAINT media_jobs_provider_check CHECK (provider IN ('simulated', 'fal', 'heygen'));
