import { z } from "zod";
import { applyBillingEvent, BillingError } from "@/lib/billing";
import { authorized, mapRevenueCat } from "@/lib/revenuecat";

export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

/**
 * RevenueCat events (App Store / Google Play purchases made in the mobile app). RevenueCat dashboard ->
 * Integrations -> Webhooks: URL https://<your domain>/api/webhooks/revenuecat, Authorization header = REVENUECAT_WEBHOOK_SECRET.
 * A purchase moves the account to REVENUECAT_PLAN_ID (default "plus"), the same plan the web app reads.
 */
export async function POST(request: Request) {
  const secret = process.env.REVENUECAT_WEBHOOK_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "REVENUECAT_NOT_CONFIGURED" }, { status: 503, headers });
  if (!authorized(request.headers.get("authorization"), secret)) return Response.json({ error: "UNAUTHORIZED" }, { status: 401, headers });
  const raw = await request.text();
  if (raw.length > 64_000) return Response.json({ error: "BODY_TOO_LARGE" }, { status: 413, headers });
  try {
    const mapped = mapRevenueCat(JSON.parse(raw), process.env.REVENUECAT_PLAN_ID || "plus");
    if (mapped.kind === "ignore") return Response.json({ received: true, ignored: mapped.reason }, { headers });
    try {
      const applied = await applyBillingEvent(mapped.event);
      return Response.json({ received: true, duplicate: !applied }, { headers });
    } catch (error) {
      // An expiry for a purchase we never recorded has nothing to undo; answering 2xx stops RevenueCat's retries.
      if (error instanceof BillingError && error.code === "UNKNOWN_SUBSCRIPTION") return Response.json({ received: true, ignored: error.code }, { headers });
      throw error;
    }
  } catch (error) {
    if (error instanceof BillingError) return Response.json({ error: error.code }, { status: error.status, headers });
    if (error instanceof z.ZodError || error instanceof SyntaxError) return Response.json({ error: "INVALID_EVENT" }, { status: 422, headers });
    console.error("revenuecat webhook failed:", (error as Error).message);
    return Response.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503, headers }); // RevenueCat retries; the event id makes retries safe
  }
}
