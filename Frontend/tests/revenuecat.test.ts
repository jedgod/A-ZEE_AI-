import { describe, expect, it } from "vitest";
import { eventSchema } from "@/lib/billing";
import { authorized, billingFor, mapRevenueCat } from "@/lib/revenuecat";

const secret = "r".repeat(40);
const future = Date.now() + 30 * 86_400_000;
const body = (event: Record<string, unknown>) => ({ api_version: "1.0", event: { id: "e1", type: "INITIAL_PURCHASE", app_user_id: "acct-1", product_id: "monthly", entitlement_ids: ["azee_pro"], original_transaction_id: "tx1", expiration_at_ms: future, price_in_purchased_currency: 9.99, currency: "USD", ...event } });

describe("revenuecat authorization", () => {
  it("accepts only the exact secret", () => {
    expect(authorized(secret, secret)).toBe(true);
    expect(authorized(secret + "x", secret)).toBe(false);
    expect(authorized("x".repeat(40), secret)).toBe(false);
    expect(authorized(null, secret)).toBe(false);
  });
});

describe("revenuecat -> billing event", () => {
  it("activates a subscription and produces a valid billing event", () => {
    const m = mapRevenueCat(body({}), "plus");
    expect(m.kind).toBe("apply");
    if (m.kind !== "apply") return;
    expect(() => eventSchema.parse(m.event)).not.toThrow();
    expect(m.event).toMatchObject({ id: "revenuecat:e1", type: "subscription.activated", data: { accountId: "acct-1", planId: "plus", providerSubscriptionId: "revenuecat:tx1", billing: "monthly", currency: "USD" } });
  });

  it("treats renewals as updates and yearly products as annual", () => {
    const m = mapRevenueCat(body({ type: "RENEWAL", product_id: "yearly" }), "plus");
    expect(m).toMatchObject({ kind: "apply", event: { type: "subscription.updated", data: { billing: "annual" } } });
    expect(billingFor("com.azee.app.annual")).toBe("annual");
  });

  it("grants a lifetime purchase with no end date", () => {
    const m = mapRevenueCat(body({ type: "NON_RENEWING_PURCHASE", product_id: "lifetime", expiration_at_ms: null }), "plus");
    expect(m.kind).toBe("apply");
    if (m.kind === "apply") expect(m.event.data.currentPeriodEnd).toBeUndefined();
  });

  it("ends access on expiration and on refunds, but not on a plain cancellation", () => {
    expect(mapRevenueCat(body({ type: "EXPIRATION", expiration_at_ms: Date.now() - 1000 }), "plus")).toMatchObject({ kind: "apply", event: { type: "subscription.canceled" } });
    expect(mapRevenueCat(body({ type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" }), "plus")).toMatchObject({ kind: "apply", event: { type: "subscription.canceled" } });
    expect(mapRevenueCat(body({ type: "CANCELLATION", cancel_reason: "UNSUBSCRIBE" }), "plus")).toMatchObject({ kind: "ignore" });
  });

  it("ignores events it cannot attribute or that are not for azee_pro", () => {
    expect(mapRevenueCat(body({ app_user_id: "$RCAnonymousID:abc", original_app_user_id: "$RCAnonymousID:abc" }), "plus")).toMatchObject({ kind: "ignore", reason: "ANONYMOUS_USER" });
    expect(mapRevenueCat(body({ entitlement_ids: ["other"] }), "plus")).toMatchObject({ kind: "ignore", reason: "OTHER_ENTITLEMENT" });
    expect(mapRevenueCat(body({ type: "TEST", entitlement_ids: null }), "plus")).toMatchObject({ kind: "ignore" });
    expect(mapRevenueCat(body({ expiration_at_ms: Date.now() - 1000 }), "plus")).toMatchObject({ kind: "ignore", reason: "ALREADY_EXPIRED" });
  });

  it("rejects a malformed body", () => {
    expect(() => mapRevenueCat({ nope: true }, "plus")).toThrow();
  });
});
