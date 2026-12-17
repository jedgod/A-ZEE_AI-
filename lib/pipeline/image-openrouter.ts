// Image generation through OpenRouter's /images endpoint. Server-side only: the key never leaves the server.
import { ollamaOnly } from "./privacy";
// Text chat already goes through lib/pipeline/registry.ts; this adds only the image route.

const BASE_URL = "https://openrouter.ai/api/v1";
export const IMAGE_MODEL = process.env.OPENROUTER_IMAGE_MODEL || "google/gemini-nano-banana-3";

export class ImageError extends Error {
  constructor(message: string, public status = 502, public code = "IMAGE_FAILED") { super(message); this.name = "ImageError"; }
}

export const ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] as const;
export const RESOLUTIONS = ["1K", "2K", "4K"] as const;
export type ImageOptions = { aspect_ratio?: (typeof ASPECT_RATIOS)[number]; resolution?: (typeof RESOLUTIONS)[number] };
export type GeneratedImageResult = { url: string; mediaType: string; expiresAt: string | number | null };

type Fetch = typeof fetch;

/** Generates one image. `fetchImpl` and `env` are injectable for tests. */
export async function generateImage(
  prompt: string,
  options: ImageOptions = {},
  deps: { fetchImpl?: Fetch; env?: Record<string, string | undefined>; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ image: GeneratedImageResult; usage: unknown }> {
  if (ollamaOnly()) throw new ImageError("Image generation isn't configured.", 503, "NOT_CONFIGURED");
  const env = deps.env ?? process.env;
  const key = env.OPENROUTERAI_API_KEY?.trim();
  if (!key) throw new ImageError("Image generation isn't configured.", 503, "NOT_CONFIGURED");
  const text = prompt.trim();
  if (!text || text.length > 4000) throw new ImageError("Prompt must be 1 to 4000 characters.", 422, "INVALID_PROMPT");
  if (options.aspect_ratio && !ASPECT_RATIOS.includes(options.aspect_ratio)) throw new ImageError("Invalid aspect ratio.", 422, "INVALID_INPUT");
  if (options.resolution && !RESOLUTIONS.includes(options.resolution)) throw new ImageError("Invalid resolution.", 422, "INVALID_INPUT");

  const deadline = AbortSignal.timeout(deps.timeoutMs ?? 120_000);
  const signal = deps.signal ? AbortSignal.any([deps.signal, deadline]) : deadline;
  let response: Response;
  try {
    response = await (deps.fetchImpl ?? fetch)(`${BASE_URL}/images`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "A-Zee" },
      body: JSON.stringify({ model: IMAGE_MODEL, prompt: text, n: 1, response_format: "url", ...options }),
      signal,
    });
  } catch {
    throw new ImageError(deadline.aborted ? "Image generation timed out." : "Could not reach the image service.", deadline.aborted ? 504 : 502, "UPSTREAM_UNREACHABLE");
  }
  const data = await response.json().catch(() => null) as { data?: { url?: string; b64_json?: string; media_type?: string }[]; expires_at?: string | number; usage?: unknown; error?: unknown } | null;
  // Upstream error bodies are never passed on; only the status class is.
  if (response.status === 402) throw new ImageError("The image service has no credits.", 503, "NO_CREDITS");
  if (!response.ok || data?.error) throw new ImageError(`The image service rejected the request (HTTP ${response.status}).`, response.status === 429 ? 429 : 502, response.status === 429 ? "RATE_LIMITED" : "UPSTREAM_REJECTED");

  for (const item of Array.isArray(data?.data) ? data!.data! : []) {
    const mediaType = item.media_type || "image/png";
    if (typeof item.url === "string") {
      try { if (new URL(item.url).protocol === "https:") return { image: { url: item.url, mediaType, expiresAt: data?.expires_at ?? null }, usage: data?.usage ?? null }; } catch { /* try inline data */ }
    }
    if (typeof item.b64_json === "string" && /^image\/(?:png|jpeg|webp|gif)$/.test(mediaType) && /^[A-Za-z0-9+/=\r\n]+$/.test(item.b64_json)) {
      return { image: { url: `data:${mediaType};base64,${item.b64_json}`, mediaType, expiresAt: null }, usage: data?.usage ?? null };
    }
  }
  throw new ImageError("No usable image was returned.", 502, "NO_IMAGE");
}
