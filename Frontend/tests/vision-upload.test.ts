import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/chat/web", () => ({ chatAllowed: async () => true }));
vi.mock("@/lib/sidebar-route", () => ({
  sidebarOwner: async () => "test-account",
  handle: (fn: () => Promise<Response>) => fn(),
  NO_STORE: { "Cache-Control": "no-store" },
}));
vi.mock("@/lib/vision/scans", () => ({ saveScan: async (_owner: string, result: unknown) => result }));

const google = vi.hoisted(() => vi.fn(async () => ({ status: "ran", model: "test", observations: {} })));
vi.mock("@/lib/vision/gemini", () => ({ googleObservations: google, geminiVisionReady: () => true }));
const external = vi.hoisted(() => ({
  classify: vi.fn(async () => ({ status: "skipped", provider: "sightengine", reason: "test" })),
  discover: vi.fn(async () => ({ status: "skipped", provider: "google_vision", reason: "test" })),
  reserve: vi.fn(async () => "provider-request" as string | null),
  finish: vi.fn(async () => undefined),
}));
vi.mock("@/lib/vision/providers", () => ({ classifyImage: external.classify, discoverImage: external.discover, classifierReady: () => true, discoveryReady: () => true }));
vi.mock("@/lib/vision/provider-budget", () => ({ reserveProviders: external.reserve, finishProviders: external.finish }));
beforeEach(() => { external.classify.mockClear(); external.discover.mockClear(); external.reserve.mockClear().mockResolvedValue("provider-request"); external.finish.mockClear(); });
beforeEach(() => google.mockClear());

import { POST } from "@/app/api/vision/detect-ai/route";
import sharp from "sharp";

async function png() { return sharp({ create: { width: 32, height: 32, channels: 3, background: "#222" } }).png().toBuffer(); }
async function send(fields: Record<string, string | undefined>, valid = true) {
  const bytes = valid ? await png() : Buffer.from("not an image");
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(bytes)]), "image.png");
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) form.append(key, value);
  return POST(new Request("http://localhost/api/vision/detect-ai", { method: "POST", body: form }));
}

describe("image scan multipart route", () => {
  it("accepts an actual image even if the mobile client sends a generic MIME type", async () => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(await png())]), "image");
    form.set("question", "Where was this taken?");
    const response = await POST(new Request("http://localhost/api/vision/detect-ai", { method: "POST", body: form }));
    expect(response.status).toBe(200);
    expect((await response.json()).data.verification.credential).toBe("absent");
  }, 15_000); // Cold native C2PA startup can exceed the default 5s on Windows.

  it("rejects an oversized multipart body without depending on Content-Length", async () => {
    const init = { method: "POST", headers: { "Content-Type": "multipart/form-data; boundary=test" },
      body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(11 * 1024 * 1024)); c.close(); } }), duplex: "half" };
    const response = await POST(new Request("http://localhost/api/vision/detect-ai", init));
    expect(response.status).toBe(413);
  });
});

describe("the user's question drives the check", () => {
  it("requires a question: missing, blank, repeated or over-long ones are refused before any work", async () => {
    for (const q of [undefined, "", "   ", "x".repeat(501)]) expect((await send({ question: q })).status).toBe(400);
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(await png())]), "image.png");
    form.append("question", "a"); form.append("question", "b");
    expect((await POST(new Request("http://localhost/api/vision/detect-ai", { method: "POST", body: form }))).status).toBe(400);
    expect(google).not.toHaveBeenCalled();
    expect(external.reserve).not.toHaveBeenCalled();
  });
  it("uses every provider without asking, passes the question to Gemini and returns it with the result", async () => {
    const response = await send({ question: "  Is this AI-generated?  " });
    expect(response.status).toBe(200);
    expect(google).toHaveBeenCalledWith(expect.any(Uint8Array), "image/png", true, undefined, "Is this AI-generated?");
    expect(external.classify).toHaveBeenCalledWith(expect.any(Uint8Array), "image/png", true);
    expect(external.discover).toHaveBeenCalledWith(expect.any(Uint8Array), true);
    const data = (await response.json()).data;
    expect(data.verification.question).toBe("Is this AI-generated?");
    expect(data.verification.consent).toEqual({ googleGemini: true, sightengine: true, googleVision: true });
  });
  it("reserves a database lease before provider calls and does no external work when the budget refuses", async () => {
    await send({ question: "q" });
    expect(external.reserve).toHaveBeenCalledWith("test-account", { googleGemini: true, sightengine: true, googleVision: true });
    expect(external.reserve.mock.invocationCallOrder[0]).toBeLessThan(external.classify.mock.invocationCallOrder[0]);
    for (const m of [google, external.classify, external.discover]) m.mockClear();
    external.reserve.mockResolvedValue(null);
    expect((await send({ question: "q" })).status).toBe(429);
    expect(external.classify).not.toHaveBeenCalled();
    expect(external.discover).not.toHaveBeenCalled();
    expect(google).not.toHaveBeenCalled();
  });
  it("validates image bytes before any external processing", async () => {
    expect((await send({ question: "q" }, false)).status).toBe(422);
    expect(google).not.toHaveBeenCalled();
    expect(external.reserve).not.toHaveBeenCalled();
  });
});
