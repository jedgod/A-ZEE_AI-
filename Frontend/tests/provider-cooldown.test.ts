import { afterEach, describe, expect, it } from "vitest";
import { cooldownFor, health } from "@/lib/pipeline/registry";
import { ProviderHttpError } from "@/05_MODEL_LAYER/compatible_branch/compatible_branch";

afterEach(() => health.reset());

describe("provider cool-down by failure type", () => {
  it("rests a rate-limited provider briefly and a timed-out one for less than a default failure", () => {
    expect(cooldownFor(new ProviderHttpError("groq", 429))).toBe(60_000);
    expect(cooldownFor(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))).toBe(30_000);
    expect(cooldownFor(new ProviderHttpError("openrouter", 500))).toBe(5 * 60_000);
  });

  it("skips a provider with no credit or a bad key for much longer, so a $0 balance is not retried", () => {
    const credit = cooldownFor(new ProviderHttpError("openrouter", 402));
    expect(credit).toBe(10 * 60_000);
    expect(cooldownFor(new ProviderHttpError("openai", 401))).toBe(credit);
  });

  it("stops cooling down once the per-failure window has passed", () => {
    health.failure("groq", cooldownFor(new ProviderHttpError("groq", 429)));
    expect(health.coolingDown("groq")).toBe(true);
    expect(health.coolingDown("groq", Date.now() + 61_000)).toBe(false);
    health.failure("openrouter", cooldownFor(new ProviderHttpError("openrouter", 402)));
    expect(health.coolingDown("openrouter", Date.now() + 61_000)).toBe(true);
  });
});
