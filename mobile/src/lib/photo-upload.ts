import { api } from "./api";
import { appendFile } from "./upload";
import { PickerMissingError } from "./docs";

/** A photo the user attached in Imagine: `photoUrl` is the hosted copy the server will use, `previewUri` the local file for showing it. */
export type SourcePhoto = { photoUrl: string; fileName: string; previewUri: string };

const TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Lets the user choose a photo (JPEG, PNG or WebP, up to 10 MB) from the gallery, Files, Google Drive or iCloud Drive and
 * uploads it to the server. Resolves null if the user cancels. The server removes it when it is taken off or goes unused.
 * Uses the document picker, loaded lazily so an older build still starts.
 */
export async function pickAndUploadPhoto(): Promise<SourcePhoto | null> {
  const missing = () => new PickerMissingError("Picking photos needs the latest version of the app. Rebuild it and try again.");
  let picker: typeof import("expo-document-picker");
  try { picker = require("expo-document-picker"); } catch { throw missing(); }
  if (typeof picker?.getDocumentAsync !== "function") throw missing();

  let result: Awaited<ReturnType<typeof picker.getDocumentAsync>>;
  try { result = await picker.getDocumentAsync({ type: TYPES, copyToCacheDirectory: true, multiple: false }); }
  catch (e) { if (/native module|ExpoDocumentPicker/i.test((e as Error).message)) throw missing(); throw e; }
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return null;
  if (asset.size && asset.size > 10 * 1024 * 1024) throw new Error("That photo is larger than 10 MB. Choose a smaller one.");

  const form = new FormData();
  await appendFile(form, "file", { uri: asset.uri, name: asset.name || `photo-${Date.now()}.jpg`, type: asset.mimeType || "image/jpeg" });
  const stored = await api<{ photoUrl: string; fileName: string }>("/api/vision/upload-photo", { method: "POST", body: form });
  return { ...stored, previewUri: asset.uri };
}

/** Asks the server to delete a photo that was attached. Best effort: an unused photo is also removed automatically after a few hours. */
export async function removeUploadedPhoto(photoUrl: string): Promise<void> {
  try { await api("/api/vision/upload-photo", { method: "DELETE", body: { photoUrl } }); } catch { /* the server's own cleanup will get it */ }
}
