import { afterEach, describe, expect, it, vi } from "vitest";
import { configuredProviders } from "@/lib/pipeline/registry";
import { buildDetection } from "@/lib/vision/detect";

afterEach(() => vi.unstubAllEnvs());

describe("AZ_PROVIDER_ORDER", () => {
  it("puts the listed provider first and keeps the others as fallbacks", () => {
    for (const key of ["OPENAI_API_KEY", "GEMINI_API_KEY", "OPENROUTERAI_API_KEY"]) vi.stubEnv(key, "test");
    for (const key of ["ANTHROPIC_API_KEY", "XAI_API_KEY", "GROQ_API_KEY", "MISTRALAI_API_KEY", "TOGETHERAI_API_KEY", "AZ_DISABLED_PROVIDERS", "AZ_PROVIDER_MODE"]) vi.stubEnv(key, "");
    vi.stubEnv("AZ_PROVIDER_ORDER", "openrouter");
    const ids = configuredProviders().map(p => p.id);
    expect(ids.slice(0, 3)).toEqual(["openrouter", "openai", "gemini"]);
  });
});

describe("an image A-Zee generated", () => {
  it("is reported as AI generated even without a signed credential", () => {
    const result = buildDetection({ credential: "absent", publicIndex: [] as never }, false, true);
    expect(result.verdict).toBe("AI_GENERATED");
    expect(result.likelySource).toBe("Generated with A-Zee");
  });
});
