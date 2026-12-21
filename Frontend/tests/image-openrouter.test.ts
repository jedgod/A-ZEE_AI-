import { describe, expect, it } from "vitest";
import { generateImage, ImageError } from "@/lib/pipeline/image-openrouter";

const env = { OPENROUTERAI_API_KEY: "test-key" };
const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

describe("generateImage", () => {
  it("returns an https url", async () => {
    const r = await generateImage("a cat", {}, { env, fetchImpl: json({ data: [{ url: "https://x.example/a.png" }], expires_at: 5 }) as never });
    expect(r.image.url).toBe("https://x.example/a.png");
  });
  it("falls back to inline base64 and refuses non-https urls", async () => {
    const r = await generateImage("a cat", {}, { env, fetchImpl: json({ data: [{ url: "http://x/a.png", b64_json: "QUJD", media_type: "image/png" }] }) as never });
    expect(r.image.url).toBe("data:image/png;base64,QUJD");
  });
  it("fails without a key, with a bad prompt or options, and with no image", async () => {
    await expect(generateImage("a", {}, { env: {} })).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    await expect(generateImage("  ", {}, { env })).rejects.toMatchObject({ code: "INVALID_PROMPT" });
    await expect(generateImage("a", { resolution: "9K" as never }, { env })).rejects.toBeInstanceOf(ImageError);
    await expect(generateImage("a", {}, { env, fetchImpl: json({ data: [] }) as never })).rejects.toMatchObject({ code: "NO_IMAGE" });
  });
  it("hides upstream error bodies and maps 429", async () => {
    const e = await generateImage("a", {}, { env, fetchImpl: json({ error: { message: "secret detail" } }, 429) as never }).catch(x => x);
    expect(e.code).toBe("RATE_LIMITED"); expect(e.message).not.toContain("secret");
  });
  it("reports missing credits (402) distinctly", async () => {
    await expect(generateImage("a", {}, { env, fetchImpl: json({ error: { code: 402 } }, 402) as never })).rejects.toMatchObject({ code: "NO_CREDITS", status: 503 });
  });
  it("never sends the key anywhere but the Authorization header", async () => {
    let sent = "";
    await generateImage("a", {}, { env, fetchImpl: (async (_u: string, init: RequestInit) => { sent = String(init.body); return new Response(JSON.stringify({ data: [{ url: "https://x/a.png" }] })); }) as never });
    expect(sent).not.toContain("test-key");
  });
});
