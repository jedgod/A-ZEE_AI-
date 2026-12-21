-- Fingerprints of pictures A-Zee generated, so an image check can confirm that a file came from here.
-- Holds no picture, prompt or account.
CREATE TABLE IF NOT EXISTS generated_images (
  sha256 TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
