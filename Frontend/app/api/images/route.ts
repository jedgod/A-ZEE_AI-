import { z } from "zod";
import { readJson } from "@/lib/http";
import { actorFor, allow, requireUser, userFailure } from "@/lib/users/auth";
import { accessFor, PlanLimitError, reserveUsage, UpgradeRequiredError } from "@/lib/plans";
import { NO_STORE } from "@/lib/staff/route";
import { ASPECT_RATIOS, generateImage, IMAGE_MODEL, ImageError, RESOLUTIONS } from "@/lib/pipeline/image-openrouter";
import { recordGenerated } from "@/lib/vision/generated";

export const runtime = "nodejs";
export const maxDuration = 120;

const body = z.object({
  prompt: z.string().min(1).max(4000),
  aspect_ratio: z.enum(ASPECT_RATIOS).optional(),
  resolution: z.enum(RESOLUTIONS).optional(),
}).strict();

/** Create one image for a signed-in account: rate limited per user and counted against the plan's monthly "images" allowance. */
export async function POST(request: Request) {
  try {
    const user = await requireUser(request, true);
    const input = body.parse(await readJson(request, 20_000));
    if (!await allow("image-generate", user.id, 5)) return Response.json({ error: "RATE_LIMITED" }, { status: 429, headers: NO_STORE });
    // The allowance is counted before the billable call and refunded if the call fails.
    const { actor } = await actorFor(request);
    const reservation = await reserveUsage(await accessFor(actor), ["images"]);
    try {
      const { image } = await generateImage(input.prompt, { aspect_ratio: input.aspect_ratio, resolution: input.resolution }, { signal: request.signal });
      // Remembered so a later image check can confirm it; a failure here must not cost the user their picture.
      await recordGenerated(image.url, IMAGE_MODEL).catch(() => console.error("Could not record a generated image"));
      return Response.json({ data: { image } }, { headers: NO_STORE });
    } catch (error) { await reservation.refund(); throw error; }
  } catch (error) {
    if (error instanceof UpgradeRequiredError) return Response.json({ error: "UPGRADE_REQUIRED", feature: error.feature, plan: error.planName }, { status: 403, headers: NO_STORE });
    if (error instanceof PlanLimitError) return Response.json({ error: "PLAN_LIMIT_REACHED", feature: error.feature, limit: error.limit, plan: error.planName }, { status: 429, headers: NO_STORE });
    if (error instanceof ImageError) return Response.json({ error: error.code }, { status: error.status, headers: NO_STORE });
    return userFailure(error);
  }
}
