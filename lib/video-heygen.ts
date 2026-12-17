import "server-only";
import { httpsUrl } from "@/lib/video-jobs";
import { ollamaOnly, requireCloudInferenceAllowed } from "@/lib/pipeline/privacy";

// HeyGen (talking-avatar video from a script) with Fish Audio as the voice. Server-side only: the keys never leave the server.
// HeyGen's v1/v2 endpoints are retired; this uses v3. The script is spoken by Fish Audio when FISH_API_KEY is set (the audio is
// handed to HeyGen), otherwise, or if the Fish step fails, by HeyGen's own voice.

const HEYGEN = "https://api.heygen.com";
const FISH = "https://api.fish.audio";

export const heygenKey = () => process.env.HEYGEN_API_KEY?.trim() || "";
export const fishKey = () => process.env.FISH_API_KEY?.trim() || "";
/** HeyGen needs to know which avatar speaks; without one the job is not sent to HeyGen. */
export const heygenReady = () => !ollamaOnly() && !!heygenKey() && !!process.env.HEYGEN_AVATAR_ID?.trim();

type Fetch = typeof fetch;
const headers = () => ({ "X-Api-Key": heygenKey(), Accept: "application/json" });

/** Fish Audio text-to-speech. Returns mp3 bytes. */
export async function fishSpeech(text: string, fetchImpl: Fetch = fetch): Promise<Uint8Array> {
  requireCloudInferenceAllowed();
  const reference = process.env.FISH_REFERENCE_ID?.trim();
  const res = await fetchImpl(`${FISH}/v1/tts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fishKey()}`, "Content-Type": "application/json", model: process.env.FISH_MODEL?.trim() || "s3-pro" },
    body: JSON.stringify({ text, format: "mp3", ...(reference ? { reference_id: reference } : {}) }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`fish ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 100) throw new Error("fish: empty audio");
  return bytes;
}

/** Uploads audio to HeyGen and returns its asset id. */
async function uploadAudio(bytes: Uint8Array, fetchImpl: Fetch): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: "audio/mpeg" }), "voice.mp3");
  const res = await fetchImpl(`${HEYGEN}/v3/assets`, { method: "POST", headers: { "X-Api-Key": heygenKey() }, body: form, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`heygen upload ${res.status}`);
  const d = (await res.json()) as { data?: { asset_id?: string; id?: string } };
  const id = d.data?.asset_id ?? d.data?.id;
  if (!id) throw new Error("heygen upload: no asset id");
  return id;
}

async function createVideo(body: Record<string, unknown>, fetchImpl: Fetch): Promise<string> {
  const res = await fetchImpl(`${HEYGEN}/v3/videos`, { method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`heygen ${res.status}`);
  const id = ((await res.json()) as { data?: { video_id?: string } }).data?.video_id;
  if (!id) throw new Error("heygen: no video id");
  return id;
}

/** Starts a HeyGen avatar video that says [script]. Returns HeyGen's video id. */
export async function submitToHeygen(script: string, opts: { resolution?: string | null }, fetchImpl: Fetch = fetch): Promise<string> {
  requireCloudInferenceAllowed();
  const base = {
    type: "avatar", avatar_id: process.env.HEYGEN_AVATAR_ID!.trim(), title: script.slice(0, 60),
    ...(opts.resolution === "1080p" ? { resolution: "1080p" } : {}),
    ...(process.env.HEYGEN_ASPECT_RATIO?.trim() ? { aspect_ratio: process.env.HEYGEN_ASPECT_RATIO.trim() } : {}),
  };
  if (fishKey()) {
    try { return await createVideo({ ...base, audio_asset_id: await uploadAudio(await fishSpeech(script, fetchImpl), fetchImpl) }, fetchImpl); }
    catch (error) { console.warn("fish voice step failed, using HeyGen's voice:", (error as Error).message.slice(0, 120)); }
  }
  const voice = process.env.HEYGEN_VOICE_ID?.trim();
  return createVideo({ ...base, script, ...(voice ? { voice_id: voice } : {}) }, fetchImpl);
}

export type HeygenState = { state: "running" } | { state: "completed"; url: string | null } | { state: "failed" } | { state: "gone" };

/** HeyGen's current state for a video. Its video link is short-lived, so the app asks again rather than keeping an old one. */
export async function heygenStatus(videoId: string, fetchImpl: Fetch = fetch): Promise<HeygenState> {
  requireCloudInferenceAllowed();
  if (!/^[A-Za-z0-9_-]{4,100}$/.test(videoId)) return { state: "gone" };
  const res = await fetchImpl(`${HEYGEN}/v3/videos/${videoId}`, { headers: headers(), signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return res.status >= 400 && res.status < 500 && res.status !== 429 ? { state: "gone" } : { state: "running" };
  const d = ((await res.json().catch(() => null)) as { data?: { status?: string; video_url?: string } } | null)?.data;
  if (d?.status === "completed") return { state: "completed", url: httpsUrl(d.video_url) };
  if (d?.status === "failed" || d?.status === "cancelled") return { state: "failed" };
  return { state: "running" };
}
