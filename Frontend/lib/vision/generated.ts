import "server-only";
import { createHash } from "node:crypto";
import { pool } from "@/lib/admin/db";
import { MAX_IMAGE_BYTES } from "./fingerprint";

// A record of the exact files A-Zee generated. A match is certain; no match proves nothing, because a screenshot,
// resize or re-save changes the file.

/** The bytes of a generated image, from the data: or https: address the image service returned. */
async function bytesOf(url: string): Promise<Buffer | null> {
  if (url.startsWith("data:")) return Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) return null;
  if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
}

export async function recordGenerated(url: string, model: string): Promise<void> {
  const bytes = await bytesOf(url);
  if (!bytes?.length) return;
  await pool.query(`INSERT INTO generated_images (sha256, model) VALUES ($1, $2) ON CONFLICT (sha256) DO NOTHING`,
    [createHash("sha256").update(bytes).digest("hex"), model.slice(0, 200)]);
}

export async function wasGeneratedHere(sha256: string): Promise<boolean> {
  return (await pool.query(`SELECT 1 FROM generated_images WHERE sha256 = $1`, [sha256])).rows.length > 0;
}
