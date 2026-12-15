import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn(async (..._a: unknown[]) => ({ rows: [] as any[], rowCount: 0 })) }));
vi.mock("@/lib/admin/db", () => ({ pool: db }));

import { acceptPhoto, MAX_OPEN_PHOTOS, MAX_PHOTO_BYTES, ownsPhoto, removePhoto, sniffImage } from "@/lib/photo-upload";
import type { UploadError, VideoStorage } from "@/lib/video-upload";

const env = process.env as Record<string, string | undefined>;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG = [0xff, 0xd8, 0xff, 0xe0];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

function storage(over: Partial<VideoStorage> = {}) {
  const removed: string[] = [];
  const s: VideoStorage = {
    configured: () => true,
    upload: vi.fn(async (_f: File) => ({ url: "https://utfs.io/f/p1.png", key: "p1" })),
    remove: vi.fn(async (key: string) => { removed.push(key); }),
    ...over,
  };
  return { s, removed };
}
const photo = (bytes: number[] = PNG, over: { type?: string; size?: number; name?: string } = {}) => {
  const f = new File([new Uint8Array(bytes)], over.name ?? "me.png", { type: over.type ?? "image/png" });
  if (over.size !== undefined) Object.defineProperty(f, "size", { value: over.size });
  return f;
};
const reject = async (p: Promise<unknown>) => (await p.then(() => null, e => e)) as UploadError;

beforeEach(() => {
  db.query.mockReset(); db.query.mockResolvedValue({ rows: [{ n: 0 }], rowCount: 1 });
  delete env.AZ_PROVIDER_MODE;
});

describe("sniffImage", () => {
  it("recognises JPEG, PNG and WebP by their first bytes only", () => {
    expect(sniffImage(new Uint8Array(JPG))).toBe("image/jpeg");
    expect(sniffImage(new Uint8Array(PNG))).toBe("image/png");
    expect(sniffImage(new Uint8Array(WEBP))).toBe("image/webp");
    expect(sniffImage(new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toBeNull(); // GIF
    expect(sniffImage(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull(); // PDF
    expect(sniffImage(new Uint8Array(0))).toBeNull();
  });
});

describe("acceptPhoto", () => {
  it("stores a valid photo and records it as a photo for the account", async () => {
    const { s } = storage();
    expect(await acceptPhoto("u1", photo(PNG, { name: "C:\\pics\\me.png" }), s)).toEqual({ photoUrl: "https://utfs.io/f/p1.png", fileName: "me.png" });
    const insert = db.query.mock.calls.find(c => String(c[0]).includes("INSERT INTO video_uploads"))!;
    expect(String(insert[0])).toContain("'photo'");
    expect(insert[1]).toEqual(["p1", "u1", "https://utfs.io/f/p1.png", "me.png"]);
  });
  it("trusts the file's bytes, not the type the phone reported", async () => {
    const { s } = storage();
    await acceptPhoto("u1", photo(JPG, { type: "application/octet-stream", name: "x.bin" }), s);
    expect((s.upload as ReturnType<typeof vi.fn>).mock.calls[0][0].type).toBe("image/jpeg");
    expect(await reject(acceptPhoto("u1", photo([0x4d, 0x5a, 0x90, 0x00], { type: "image/png" }), storage().s))).toMatchObject({ status: 415, code: "UNSUPPORTED_IMAGE" });
  });
  it("is refused in ollama-only mode before storage is touched", async () => {
    env.AZ_PROVIDER_MODE = "ollama-only";
    const { s } = storage();
    expect(await reject(acceptPhoto("u1", photo(), s))).toMatchObject({ status: 403, code: "EXTERNAL_DATA_DISABLED" });
    expect(s.upload).not.toHaveBeenCalled();
  });
  it("reports missing storage configuration", async () => {
    expect(await reject(acceptPhoto("u1", photo(), storage({ configured: () => false }).s))).toMatchObject({ status: 503, code: "STORAGE_NOT_CONFIGURED" });
  });
  it("enforces the 10 MB limit and rejects empty files", async () => {
    expect(await reject(acceptPhoto("u1", photo(PNG, { size: MAX_PHOTO_BYTES + 1 }), storage().s))).toMatchObject({ status: 413, code: "PHOTO_TOO_LARGE" });
    await acceptPhoto("u1", photo(PNG, { size: MAX_PHOTO_BYTES }), storage().s);
    expect(await reject(acceptPhoto("u1", photo(PNG, { size: 0 }), storage().s))).toMatchObject({ status: 422, code: "EMPTY_FILE" });
  });
  it("limits how many photos an account can have attached, counting photos only", async () => {
    db.query.mockImplementation(async (sql: unknown) => (String(sql).includes("count(*)") ? { rows: [{ n: MAX_OPEN_PHOTOS }], rowCount: 1 } : { rows: [], rowCount: 0 }));
    const { s } = storage();
    expect(await reject(acceptPhoto("u1", photo(), s))).toMatchObject({ status: 429, code: "TOO_MANY_PHOTOS" });
    expect(s.upload).not.toHaveBeenCalled();
    expect(String(db.query.mock.calls.find(c => String(c[0]).includes("count(*)"))![0])).toContain("kind = 'photo'");
  });
  it("reports a storage failure without recording anything", async () => {
    const { s } = storage({ upload: vi.fn(async () => { throw new Error("boom"); }) });
    expect(await reject(acceptPhoto("u1", photo(), s))).toMatchObject({ status: 502, code: "UPLOAD_FAILED" });
    expect(db.query.mock.calls.some(c => String(c[0]).includes("INSERT INTO video_uploads"))).toBe(false);
  });
});

describe("ownsPhoto", () => {
  it("only accepts the account's own, not-yet-deleted photos, never a clip", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await ownsPhoto("u2", "https://utfs.io/f/p1.png")).toBe(false);
    const [sql, params] = db.query.mock.calls[0] as [string, string[]];
    expect(sql).toContain("owner_id = $1"); expect(sql).toContain("kind = 'photo'"); expect(sql).toContain("deleted_at IS NULL");
    expect(params).toEqual(["u2", "https://utfs.io/f/p1.png"]);
  });
});

describe("removePhoto", () => {
  it("deletes only the account's own photo and marks it deleted", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ file_key: "p1" }], rowCount: 1 });
    const { s, removed } = storage();
    expect(await removePhoto("u1", "https://utfs.io/f/p1.png", s)).toBe(true);
    expect(removed).toEqual(["p1"]);
    const [sql, params] = db.query.mock.calls[0] as [string, string[]];
    expect(sql).toContain("owner_id = $1"); expect(sql).toContain("kind = 'photo'");
    expect(params).toEqual(["u1", "https://utfs.io/f/p1.png"]);
    expect(String(db.query.mock.calls[1][0])).toContain("SET deleted_at");
  });
  it("does nothing for a photo that is not theirs, a clip, or already gone", async () => {
    db.query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const { s } = storage();
    expect(await removePhoto("u2", "https://utfs.io/f/p1.png", s)).toBe(false);
    expect(s.remove).not.toHaveBeenCalled();
    expect(db.query).toHaveBeenCalledTimes(1);
  });
  it("keeps the record for a retry when storage cannot delete the file", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ file_key: "p1" }], rowCount: 1 });
    await removePhoto("u1", "https://utfs.io/f/p1.png", storage({ remove: vi.fn(async () => { throw new Error("down"); }) }).s);
    expect(db.query).toHaveBeenCalledTimes(1); // no UPDATE
  });
});
