import "server-only";
import { pool } from "@/lib/admin/db";
import { ollamaOnly } from "@/lib/pipeline/privacy";
import { purgeStale, UploadError, uploadThingStorage, type VideoStorage } from "@/lib/video-upload";

// Photos uploaded in Imagine, to be edited or turned into a video. They share the clip storage and table
// (kind = 'photo'), are recorded against the account that uploaded them, and are removed when the user takes
// them off, or after a few hours if nothing used them. Never available in ollama-only privacy mode.

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_OPEN_PHOTOS = 6;

/** The image type from the file's first bytes. The type the phone reports is not trusted. */
export function sniffImage(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/** Validates and stores a photo for the account. Throws UploadError with the HTTP status to return. */
export async function acceptPhoto(ownerId: string, file: File, storage: VideoStorage = uploadThingStorage) {
  if (ollamaOnly()) throw new UploadError(403, "EXTERNAL_DATA_DISABLED"); // photos never leave the machine in private mode
  if (!storage.configured()) throw new UploadError(503, "STORAGE_NOT_CONFIGURED");
  if (file.size <= 0) throw new UploadError(422, "EMPTY_FILE");
  if (file.size > MAX_PHOTO_BYTES) throw new UploadError(413, "PHOTO_TOO_LARGE");
  const type = sniffImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!type) throw new UploadError(415, "UNSUPPORTED_IMAGE");
  await purgeStale(storage);
  const open = (await pool.query(`SELECT count(*)::int AS n FROM video_uploads WHERE owner_id = $1 AND kind = 'photo' AND deleted_at IS NULL`, [ownerId])).rows[0].n;
  if (open >= MAX_OPEN_PHOTOS) throw new UploadError(429, "TOO_MANY_PHOTOS");
  const name = file.name.split(/[\\/]/).pop()?.replace(/[\r\n\u0000-\u001f]+/g, " ").trim().slice(0, 200) || "photo";
  let stored: { url: string; key: string };
  try { stored = await storage.upload(new File([file], name, { type })); } catch (error) { console.warn("photo upload failed:", (error as Error).message.slice(0, 200)); throw new UploadError(502, "UPLOAD_FAILED"); }
  await pool.query(`INSERT INTO video_uploads (file_key, owner_id, url, file_name, kind) VALUES ($1, $2, $3, $4, 'photo')`, [stored.key, ownerId, stored.url, name]);
  return { photoUrl: stored.url, fileName: name };
}

/** True when this URL is a photo this account uploaded and has not yet been cleaned up. Image to Video accepts no other source. */
export async function ownsPhoto(ownerId: string, url: string): Promise<boolean> {
  return (await pool.query(`SELECT 1 FROM video_uploads WHERE owner_id = $1 AND url = $2 AND kind = 'photo' AND deleted_at IS NULL`, [ownerId, url])).rowCount === 1;
}

/** Deletes one of the account's own photos. Resolves false when it is not theirs, or already gone. */
export async function removePhoto(ownerId: string, url: string, storage: VideoStorage = uploadThingStorage): Promise<boolean> {
  const r = await pool.query(`SELECT file_key FROM video_uploads WHERE owner_id = $1 AND url = $2 AND kind = 'photo' AND deleted_at IS NULL`, [ownerId, url]);
  if (r.rowCount !== 1) return false;
  if (storage.configured()) {
    try { await storage.remove(r.rows[0].file_key); } catch (error) { console.warn("photo delete failed:", (error as Error).message.slice(0, 200)); return true; } // the row stays, so the stale purge retries it
  }
  await pool.query(`UPDATE video_uploads SET deleted_at = now() WHERE file_key = $1`, [r.rows[0].file_key]);
  return true;
}
