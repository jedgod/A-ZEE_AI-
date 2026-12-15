import { z } from "zod";
import { readJson } from "@/lib/http";
import { handle, NO_STORE, sidebarOwner } from "@/lib/sidebar-route";
import { allow } from "@/lib/users/auth";
import { acceptPhoto, MAX_PHOTO_BYTES, removePhoto } from "@/lib/photo-upload";
import { UploadError } from "@/lib/video-upload";
import { ollamaOnly } from "@/lib/pipeline/privacy";

export const runtime = "nodejs";

/**
 * POST /api/vision/upload-photo (multipart, field "file"; JPEG, PNG or WebP up to 10 MB) -> { data: { photoUrl, fileName } }.
 * Hosts the photo temporarily for Imagine (editing, or the start of a video). Refused in ollama-only privacy mode,
 * for signed-out requests, and when cloud storage (UPLOADTHING_TOKEN) is not set up.
 */
export function POST(request: Request) {
  return handle(async () => {
    if (ollamaOnly()) return Response.json({ error: "EXTERNAL_DATA_DISABLED" }, { status: 403, headers: NO_STORE });
    const owner = await sidebarOwner(request, true);
    const length = Number(request.headers.get("content-length"));
    if (Number.isFinite(length) && length > MAX_PHOTO_BYTES + 200_000) return Response.json({ error: "PHOTO_TOO_LARGE" }, { status: 413, headers: NO_STORE });
    if (!await allow("photo-upload", owner, 10)) return Response.json({ error: "RATE_LIMITED" }, { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } });
    let file: FormDataEntryValue | null;
    try { file = (await request.formData()).get("file"); } catch { return Response.json({ error: "INVALID_UPLOAD" }, { status: 400, headers: NO_STORE }); }
    if (!(file instanceof File)) return Response.json({ error: "NO_FILE" }, { status: 400, headers: NO_STORE });
    try {
      return Response.json({ data: await acceptPhoto(owner, file) }, { status: 201, headers: NO_STORE });
    } catch (error) {
      if (error instanceof UploadError) return Response.json({ error: error.code }, { status: error.status, headers: NO_STORE });
      throw error;
    }
  });
}

const removal = z.object({ photoUrl: z.string().url().max(2048) }).strict();

/** DELETE /api/vision/upload-photo { photoUrl } -> { data: { removed } }. Only the account's own photos can be removed. */
export function DELETE(request: Request) {
  return handle(async () => {
    const owner = await sidebarOwner(request, true);
    if (!await allow("photo-upload", owner, 10)) return Response.json({ error: "RATE_LIMITED" }, { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } });
    const input = removal.safeParse(await readJson(request, 5_000).catch(() => null));
    if (!input.success) return Response.json({ error: "INVALID_INPUT" }, { status: 400, headers: NO_STORE });
    return Response.json({ data: { removed: await removePhoto(owner, input.data.photoUrl) } }, { headers: NO_STORE });
  });
}
