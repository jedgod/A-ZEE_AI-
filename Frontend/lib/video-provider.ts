import "server-only";
import { ollamaOnly } from "@/lib/pipeline/privacy";
import { ownsSource, releaseSource } from "@/lib/video-upload";
import { ownsPhoto } from "@/lib/photo-upload";
import { heygenReady, heygenStatus, submitToHeygen } from "@/lib/video-heygen";
import type { FailureReason } from "@/lib/video-jobs";
import { createJob, failJob, finishJob, getJob, httpsUrl, jobRef, realJobsToday, setProvider, type MediaJob } from "@/lib/video-jobs";

// Where a video job is actually made.
//  - "fal":       a real Fal.ai request (needs FAL_KEY, and the server must not be in AZ_PROVIDER_MODE=ollama-only).
//  - "heygen":    a HeyGen avatar video from a script (create_video only), voiced by Fish Audio when FISH_API_KEY is set.
//  - "simulated": a preview with a sample clip, so the whole app flow can be tried without a key or a bill.
//                 It is labelled as simulated in the job and in the app, and never pretends to be the prompt's video.
// A Fal job finishes through the webhook when VIDEO_WEBHOOK_BASE_URL (a public https address) is set, and is also
// checked against Fal's queue whenever the app asks for the job, so it works with no public tunnel at all.

export type Provider = "simulated" | "fal" | "heygen";
export const SIM_SECONDS = 8;
const GIVE_UP_MS = 30 * 60 * 1000;
const SAMPLE_CLIP = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

/** The provider's HTTP status is the last number in the error text ("heygen 402", "fal 429"). */
const failureOf = (error: Error): FailureReason => {
  const status = Number(/\b(\d{3})$/.exec(error.message.trim())?.[1]);
  return status === 402 ? "NO_CREDITS" : status === 401 || status === 403 ? "NOT_AUTHORIZED" : status === 429 ? "RATE_LIMITED" : "REJECTED";
};

export class DailyLimitError extends Error { constructor() { super("DAILY_VIDEO_LIMIT"); } }
/** An Edit Video job named a clip the account did not upload (or one already deleted). */
export class SourceNotFoundError extends Error { constructor() { super("SOURCE_NOT_FOUND"); } }

const falKey = () => process.env.FAL_KEY?.trim() || "";
const MODEL_ID = /^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9._-]*)+$/i;
// Model ids are configurable; the defaults are starting points to confirm against Fal's current catalogue.
const model = (kind: MediaJob["kind"]) => {
  const env = process.env;
  const id = (kind === "edit_video"
    ? env.FAL_EDIT_VIDEO_MODEL || env.FAL_VIDEO_EDIT_MODEL || "fal-ai/wan-v2.1/v2v"
    : kind === "image_to_video"
      ? env.FAL_IMAGE_VIDEO_MODEL || "fal-ai/minimax/video-01/image-to-video" // not confirmed against Fal's catalogue: set FAL_IMAGE_VIDEO_MODEL to the model you want
      : env.FAL_CREATE_VIDEO_MODEL || env.FAL_VIDEO_MODEL || "fal-ai/minimax/video-01")?.trim();
  return id && MODEL_ID.test(id) ? id : null;
};
// Video models differ in what they accept: some take no length or resolution at all, others want other names or values.
// The length and resolution a user picks are recorded on the job, but only sent to Fal when FAL_VIDEO_OPTIONS=on, which
// means "my video model takes `duration` (whole seconds) and `resolution` ("480p" | "720p" | "1080p")". Otherwise the model uses its own.
const sendsOptions = (kind: MediaJob["kind"]) => kind !== "edit_video" && /^(on|true|1)$/i.test(process.env.FAL_VIDEO_OPTIONS?.trim() || "");
const dailyLimit = () => Math.max(1, Number(process.env.VIDEO_DAILY_LIMIT) || 5);

/** Which engine would handle a job of this kind right now. */
export function chooseProvider(kind: MediaJob["kind"]): Provider {
  if (ollamaOnly()) return "simulated"; // private mode: prompts and videos never go to an outside service
  if (kind === "create_video" && heygenReady()) return "heygen"; // a script spoken by an avatar, voiced by Fish Audio when it is set up
  if (!falKey() || !model(kind)) return "simulated";
  return "fal";
}

const webhookUrl = (jobId: string) => {
  const base = process.env.VIDEO_WEBHOOK_BASE_URL?.trim().replace(/\/+$/, ""), secret = process.env.VIDEO_WEBHOOK_SECRET;
  if (!base || !secret || !/^https:\/\//.test(base)) return null;
  return `${base}/api/webhooks/video?jobId=${jobId}&token=${encodeURIComponent(secret)}`;
};

type Ref = { statusUrl: string; responseUrl: string };
/** Only Fal's own queue host is ever called with the key. */
const queueUrl = (v: unknown): string | null => {
  try { const u = new URL(String(v)); return u.protocol === "https:" && u.hostname === "queue.fal.run" ? u.toString() : null; } catch { return null; }
};

async function submitToFal(job: MediaJob, fetchImpl: typeof fetch): Promise<Ref> {
  const id = model(job.kind)!;
  const hook = webhookUrl(job.id);
  const res = await fetchImpl(`https://queue.fal.run/${id}${hook ? `?fal_webhook=${encodeURIComponent(hook)}` : ""}`, {
    method: "POST",
    headers: { Authorization: `Key ${falKey()}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ prompt: job.prompt, ...(job.kind === "edit_video" && job.inputUrl ? { video_url: job.inputUrl } : {}), ...(job.kind === "image_to_video" && job.inputUrl ? { image_url: job.inputUrl } : {}), ...(sendsOptions(job.kind) ? { ...(job.durationSeconds ? { duration: job.durationSeconds } : {}), ...(job.resolution ? { resolution: job.resolution } : {}) } : {}) }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`fal ${res.status}`);
  const data = await res.json() as { status_url?: string; response_url?: string };
  const statusUrl = queueUrl(data.status_url), responseUrl = queueUrl(data.response_url);
  if (!statusUrl || !responseUrl) throw new Error("fal: unexpected response");
  return { statusUrl, responseUrl };
}

/**
 * Creates the job for the account and hands it to its engine. A real (Fal) job counts against a daily limit
 * (VIDEO_DAILY_LIMIT, default 5) because each one costs money; simulated previews are free and unlimited.
 * If Fal rejects the request the job is returned already failed.
 */
export async function startJob(ownerId: string, input: Parameters<typeof createJob>[1], fetchImpl: typeof fetch = fetch): Promise<MediaJob> {
  if (input.kind === "edit_video" && !(input.inputUrl && await ownsSource(ownerId, input.inputUrl))) throw new SourceNotFoundError();
  if (input.kind === "image_to_video" && !(input.inputUrl && await ownsPhoto(ownerId, input.inputUrl))) throw new SourceNotFoundError();
  const provider = chooseProvider(input.kind);
  if (provider !== "simulated" && await realJobsToday(ownerId) >= dailyLimit()) throw new DailyLimitError();
  const job = await createJob(ownerId, input);
  if (provider === "simulated") return job; // the column default is already "simulated"
  try {
    if (provider === "heygen") {
      await setProvider(job.id, "heygen", JSON.stringify({ videoId: await submitToHeygen(job.prompt, { resolution: job.resolution }, fetchImpl) }));
      return { ...job, provider: "heygen" };
    }
    await setProvider(job.id, "fal", JSON.stringify(await submitToFal(job, fetchImpl)));
    return { ...job, provider: "fal", optionsApplied: sendsOptions(job.kind) };
  } catch (error) {
    console.warn("video provider submit failed:", (error as Error).message.slice(0, 200));
    await failJob(job.id);
    await releaseSource(job.id);
    return { ...job, provider, status: "failed", failure: failureOf(error as Error) };
  }
}

const videoOf = (data: any): string | null => httpsUrl(data?.video?.url) ?? httpsUrl(data?.videos?.[0]?.url) ?? httpsUrl(data?.output?.video?.url) ?? httpsUrl(data?.url);

/**
 * Brings a still-processing job up to date and returns the latest version. A simulated job completes once its
 * few seconds are up; a Fal job is checked against Fal's queue. Anything else is returned as it is.
 */
export async function refreshJob(ownerId: string, job: MediaJob, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<MediaJob> {
  if (job.status !== "processing") { if (job.kind !== "create_video") await releaseSource(job.id); return job; } // finished (possibly by webhook): make sure the source clip or photo is gone
  const age = now - new Date(job.createdAt).getTime();
  if (job.provider === "simulated") {
    if (age >= SIM_SECONDS * 1000) await finishJob(job.id, { status: "completed", videoUrl: httpsUrl(process.env.VIDEO_SIM_URL) ?? SAMPLE_CLIP });
  } else if (job.provider === "heygen") {
    try {
      const videoId = (JSON.parse((await jobRef(job.id)) ?? "null") as { videoId?: string } | null)?.videoId;
      const r = videoId ? await heygenStatus(videoId, fetchImpl) : { state: "gone" as const };
      if (r.state === "completed") await finishJob(job.id, r.url ? { status: "completed", videoUrl: r.url } : { status: "failed", videoUrl: null });
      else if (r.state === "failed" || r.state === "gone") await failJob(job.id);
    } catch { /* a network blip is retried on the next poll */ }
    if (age > GIVE_UP_MS) await failJob(job.id);
  } else if (job.provider === "fal" && falKey()) {
    try {
      const ref = JSON.parse((await jobRef(job.id)) ?? "null") as Ref | null;
      const statusUrl = queueUrl(ref?.statusUrl), responseUrl = queueUrl(ref?.responseUrl);
      if (!statusUrl || !responseUrl) { await failJob(job.id); }
      else {
        const headers = { Authorization: `Key ${falKey()}`, Accept: "application/json" };
        const status = await fetchImpl(statusUrl, { headers, signal: AbortSignal.timeout(15_000) });
        if (status.ok) {
          if ((await status.json() as { status?: string }).status === "COMPLETED") {
            const result = await fetchImpl(responseUrl, { headers, signal: AbortSignal.timeout(15_000) });
            const url = result.ok ? videoOf(await result.json().catch(() => null)) : null;
            await finishJob(job.id, url ? { status: "completed", videoUrl: url } : { status: "failed", videoUrl: null });
          }
        } else if (status.status >= 400 && status.status < 500) await failJob(job.id); // the request is gone or was refused
      }
    } catch { /* a network blip is retried on the next poll */ }
    if (age > GIVE_UP_MS) await failJob(job.id); // no result after 30 minutes
  }
  const latest = (await getJob(ownerId, job.id)) ?? job;
  if (latest.status !== "processing" && latest.kind !== "create_video") await releaseSource(latest.id); // the provider is done with the clip or photo
  return latest;
}
