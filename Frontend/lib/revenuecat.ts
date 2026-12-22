import "server-only";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { eventSchema } from "@/lib/billing";

// RevenueCat webhook -> the app's provider-neutral billing event (lib/billing.ts).
// RevenueCat authenticates by sending the exact "Authorization" header value you set in its dashboard,
// so the check is a constant-time comparison with REVENUECAT_WEBHOOK_SECRET.
// The RevenueCat app user id is the AZ account id (the mobile app calls Purchases.logIn(user.id)).

/** The entitlement that unlocks the paid plan. Must match the entitlement identifier in RevenueCat. */
export const ENTITLEMENT = "azee_pro";

export function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const revenueCatEvent = z.object({
  event: z.object({
    id: z.string().min(1).max(200),
    type: z.string().min(1).max(60),
    app_user_id: z.string().max(200).optional(),
    original_app_user_id: z.string().max(200).optional(),
    product_id: z.string().max(200).nullish(),
    entitlement_ids: z.array(z.string().max(100)).nullish(),
    original_transaction_id: z.string().max(200).nullish(),
    transaction_id: z.string().max(200).nullish(),
    expiration_at_ms: z.number().nullish(),
    price_in_purchased_currency: z.number().nonnegative().nullish(),
    currency: z.string().max(10).nullish(),
    cancel_reason: z.string().max(60).nullish(),
    store: z.string().max(40).nullish(),
  }).passthrough(),
}).passthrough();

export type Mapped = { kind: "apply"; event: z.infer<typeof eventSchema> } | { kind: "ignore"; reason: string };

/** Types that grant or extend access. Lifetime purchases arrive as NON_RENEWING_PURCHASE with no expiry. */
const GRANTS = new Set(["INITIAL_PURCHASE", "RENEWAL", "PRODUCT_CHANGE", "UNCANCELLATION", "NON_RENEWING_PURCHASE"]);
/** CANCELLATION only means "will not renew" (access continues until EXPIRATION), unless it was a refund. */
const REFUND_REASONS = new Set(["CUSTOMER_SUPPORT", "DEVELOPER_INITIATED"]);

export function billingFor(productId: string | null | undefined): "monthly" | "annual" {
  return /year|annual/i.test(productId ?? "") ? "annual" : "monthly";
}

/** Maps a RevenueCat webhook body to a billing event, or says why it is ignored. Throws a ZodError for a malformed body. */
export function mapRevenueCat(body: unknown, planId: string): Mapped {
  const { event: e } = revenueCatEvent.parse(body);
  const entitlements = e.entitlement_ids ?? [];
  if (entitlements.length && !entitlements.includes(ENTITLEMENT)) return { kind: "ignore", reason: "OTHER_ENTITLEMENT" };

  const accountId = e.app_user_id && !e.app_user_id.startsWith("$RCAnonymousID:") ? e.app_user_id : e.original_app_user_id;
  if (!accountId || accountId.startsWith("$RCAnonymousID:")) return { kind: "ignore", reason: "ANONYMOUS_USER" };
  const subscriptionId = e.original_transaction_id ?? e.transaction_id;
  if (!subscriptionId) return { kind: "ignore", reason: "NO_TRANSACTION" };

  const ends = e.type === "EXPIRATION" || (e.type === "CANCELLATION" && REFUND_REASONS.has(e.cancel_reason ?? ""));
  if (!ends && !GRANTS.has(e.type)) return { kind: "ignore", reason: `UNHANDLED_${e.type}` };

  const expires = e.expiration_at_ms ? new Date(e.expiration_at_ms) : null;
  if (!ends && expires && expires.getTime() <= Date.now()) return { kind: "ignore", reason: "ALREADY_EXPIRED" };

  return {
    kind: "apply",
    event: {
      id: `revenuecat:${e.id}`,
      type: ends ? "subscription.canceled" : e.type === "INITIAL_PURCHASE" || e.type === "NON_RENEWING_PURCHASE" ? "subscription.activated" : "subscription.updated",
      data: {
        accountId,
        planId,
        providerSubscriptionId: `revenuecat:${subscriptionId}`,
        provider: "revenuecat",
        billing: billingFor(e.product_id),
        ...(expires && !ends ? { currentPeriodEnd: expires.toISOString() } : {}),
        ...(e.price_in_purchased_currency != null && /^[A-Z]{3}$/.test(e.currency ?? "") ? { pricePaid: e.price_in_purchased_currency, currency: e.currency! } : {}),
      },
    },
  };
}
