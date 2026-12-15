import { useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Logo } from "./logo";
import { VideoJobCard, type VideoJob } from "./video-job-card";
import { api } from "@/lib/api";
import type { SourceClip } from "@/lib/video-upload";
import { pickAndUploadPhoto, removeUploadedPhoto, type SourcePhoto } from "@/lib/photo-upload";
import { C, SIZE } from "@/lib/chat-theme";

export type GeneratedImage = { id: string; prompt: string; uri: string; ratio?: AspectRatio };

// The same values /api/images accepts. "Auto" sends nothing, so the image model picks.
const RATIOS = ["Auto", "1:1", "4:5", "5:4", "3:4", "4:3", "2:3", "3:2", "9:16", "16:9", "21:9"] as const;
const SIZES = ["Auto", "1K", "2K"] as const;
// Video: "Auto" sends nothing, so the video model uses its own length and resolution.
const LENGTHS = ["Auto", "5s", "10s", "15s"] as const;
const QUALITIES = ["Auto", "480p", "720p", "1080p"] as const;
export type AspectRatio = Exclude<(typeof RATIOS)[number], "Auto">;
export type ImageOptions = { aspect_ratio?: AspectRatio; resolution?: Exclude<(typeof SIZES)[number], "Auto"> };

/** Width divided by height, for drawing a result at the shape that was asked for. */
const shape = (ratio?: AspectRatio) => {
  if (!ratio) return 1;
  const [w, h] = ratio.split(":").map(Number);
  return w / h;
};

/** Style chips steer the prompt; "Default" adds nothing. */
async function generateOnServer(prompt: string, style: string, options: ImageOptions): Promise<GeneratedImage> {
  const text = style === "Default" ? prompt : `${prompt}\n\nStyle: ${style.toLowerCase()}.`;
  const r = await api<{ image: { url: string } }>("/api/images", { method: "POST", body: { prompt: text, ...options } });
  return { id: `${Date.now()}`, prompt, uri: r.image.url, ratio: options.aspect_ratio };
}

const STYLES = ["Default", "Cinematic", "Anime", "Photo", "Sketch"] as const;

/** One labelled, sideways-scrolling row of choices; exactly one is selected. */
function OptionRow<T extends string>({ label, options, value, onChange, disabled }: { label: string; options: readonly T[]; value: T; onChange: (value: T) => void; disabled: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 10 }}>
      <Text style={{ color: C.muted, fontSize: 12, width: 40 }}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="radiogroup" accessibilityLabel={label} contentContainerStyle={{ gap: 6 }}>
        {options.map(option => (
          <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: value === option, disabled }} disabled={disabled} onPress={() => onChange(option)}
            style={{ minWidth: 44, height: 34, paddingHorizontal: 10, borderRadius: 17, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: value === option ? C.ink : C.line, backgroundColor: value === option ? C.pill : "transparent" }}>
            <Text style={{ color: value === option ? C.ink : C.muted, fontSize: 13, fontWeight: "500" }}>{option}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * The Imagine tab: a prompt card (text, Upload, Style, Generate) above a two-column gallery.
 * Images come from the server's /api/images route (signed-in accounts only). Pass `onGenerate`
 * to override how an image is made.
 */
export function ImagineView({ onGenerate, kind, onKindChange, clip, onClearClip }: { onGenerate?: (prompt: string, style: string, options: ImageOptions) => Promise<GeneratedImage>; kind: "image" | "video"; onKindChange: (kind: "image" | "video") => void; clip?: SourceClip | null; onClearClip?: () => void }) {
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<(typeof STYLES)[number]>("Default");
  const [images, setImages] = useState<GeneratedImage[]>([]);
  const [photo, setPhoto] = useState<SourcePhoto | null>(null);
  const [uploading, setUploading] = useState(false);
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>("Auto");
  const [size, setSize] = useState<(typeof SIZES)[number]>("Auto");
  const [length, setLength] = useState<(typeof LENGTHS)[number]>("Auto");
  const [quality, setQuality] = useState<(typeof QUALITIES)[number]>("Auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    const text = prompt.trim();
    if (!text || busy) return;
    if (kind === "video") {
      if (clip && photo) { setError("Remove the photo or the video clip first. A video can start from one or the other."); return; }
      setBusy(true); setError("");
      try {
        // An edit keeps the clip's own length and size, so only new videos carry these.
        const options = { ...(length !== "Auto" && { durationSeconds: parseInt(length, 10) }), ...(quality !== "Auto" && { resolution: quality }) };
        const body = clip ? { kind: "edit_video", prompt: text, inputUrl: clip.videoUrl }
          : photo ? { kind: "image_to_video", prompt: text, inputUrl: photo.photoUrl, ...options }
          : { kind: "create_video", prompt: text, ...options };
        const r = await api<{ job: VideoJob }>("/api/jobs", { method: "POST", body });
        setJobs(list => [r.job, ...list]); setPrompt("");
        if (clip) onClearClip?.(); // the server deletes the clip when the edit finishes
        if (photo) setPhoto(null); // and the photo when the video finishes
      } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      return;
    }
    setBusy(true); setError("");
    try {
      const options: ImageOptions = { ...(ratio !== "Auto" && { aspect_ratio: ratio }), ...(size !== "Auto" && { resolution: size }) };
      const image = await (onGenerate ?? generateOnServer)(text, style, options);
      setImages(list => [image, ...list]); setPrompt("");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  async function attachPhoto() {
    if (uploading || busy) return;
    setUploading(true); setError("");
    try {
      const picked = await pickAndUploadPhoto();
      if (picked) { if (photo) void removeUploadedPhoto(photo.photoUrl); setPhoto(picked); }
    } catch (e) { setError((e as Error).message); } finally { setUploading(false); }
  }
  function detachPhoto() {
    if (photo) void removeUploadedPhoto(photo.photoUrl);
    setPhoto(null);
  }

  const chip = { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 17, backgroundColor: C.pill };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 14, paddingBottom: 28, flexGrow: 1 }}>
      <View style={{ backgroundColor: C.surface, borderRadius: 20, padding: 16, marginBottom: 16 }}>
        <View accessibilityRole="tablist" style={{ flexDirection: "row", alignSelf: "flex-start", backgroundColor: C.bg, borderRadius: 999, padding: 3, marginBottom: 12 }}>
          {(["image", "video"] as const).map(k => (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: kind === k }} onPress={() => { onKindChange(k); setError(""); }}
              style={{ paddingHorizontal: 16, height: 30, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: kind === k ? C.pill : "transparent" }}>
              <Text style={{ color: kind === k ? C.ink : C.muted, fontSize: 13, fontWeight: "600" }}>{k === "image" ? "Image" : "Video"}</Text>
            </Pressable>
          ))}
        </View>
        {kind === "video" && clip ? (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 38, borderRadius: 19, paddingHorizontal: 14, backgroundColor: C.bg, marginBottom: 10 }}>
            <Text numberOfLines={1} style={{ color: C.ink, fontSize: 13, flex: 1 }}>🎬 {clip.fileName}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Remove video" hitSlop={10} onPress={() => onClearClip?.()}><Text style={{ color: C.muted, fontSize: 16, paddingLeft: 12 }}>✕</Text></Pressable>
          </View>
        ) : null}
        {photo ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <Image source={{ uri: photo.previewUri }} accessibilityLabel={`Attached photo ${photo.fileName}`} style={{ width: 44, height: 44, borderRadius: 10, backgroundColor: C.bg }} resizeMode="cover" />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: C.ink, fontSize: 13 }}>{photo.fileName}</Text>
              <Text style={{ color: C.muted, fontSize: 12 }}>{kind === "video" ? "Attached. The video will start from this photo." : "Attached. Editing a photo isn't available yet."}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Remove photo" hitSlop={10} onPress={detachPhoto}><Text style={{ color: C.muted, fontSize: 16, paddingLeft: 12 }}>✕</Text></Pressable>
          </View>
        ) : null}
        <TextInput
          accessibilityLabel="Describe the image" value={prompt} onChangeText={t => { setPrompt(t); setError(""); }} multiline editable={!busy}
          placeholder={kind === "video" ? (clip ? "Describe how to edit this video…" : photo ? "Describe how the photo should move…" : "Describe the video you want…") : "Describe the image you want…"} placeholderTextColor={C.muted} selectionColor={C.ink}
          style={{ color: C.ink, fontSize: SIZE.placeholder, lineHeight: 24, minHeight: 72, maxHeight: 160, textAlignVertical: "top", padding: 0 }} />
        {kind === "image" ? (
          <>
            <OptionRow label="Ratio" options={RATIOS} value={ratio} onChange={v => { setRatio(v); setError(""); }} disabled={busy} />
            <OptionRow label="Size" options={SIZES} value={size} onChange={v => { setSize(v); setError(""); }} disabled={busy} />
          </>
        ) : !clip ? (
          <>
            <OptionRow label="Length" options={LENGTHS} value={length} onChange={v => { setLength(v); setError(""); }} disabled={busy} />
            <OptionRow label="Size" options={QUALITIES} value={quality} onChange={v => { setQuality(v); setError(""); }} disabled={busy} />
          </>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Upload a photo" accessibilityState={{ busy: uploading, disabled: uploading || busy }} disabled={uploading || busy} onPress={() => void attachPhoto()} style={[chip, { opacity: uploading || busy ? 0.45 : 1 }]}>
              <Text style={{ fontSize: 14 }}>📷</Text><Text style={{ color: C.ink, fontSize: 13, fontWeight: "500" }}>{uploading ? "Uploading…" : photo ? "Change" : "Upload"}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Style: ${style}`} onPress={() => setStyle(STYLES[(STYLES.indexOf(style) + 1) % STYLES.length])} style={chip}>
              <Text style={{ fontSize: 14 }}>✨</Text><Text style={{ color: C.ink, fontSize: 13, fontWeight: "500" }}>{style === "Default" ? "Style" : style}</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !prompt.trim(), busy }} disabled={busy || !prompt.trim()} onPress={() => void generate()}
            style={{ height: 38, paddingHorizontal: 18, borderRadius: 19, backgroundColor: C.ink, alignItems: "center", justifyContent: "center", opacity: busy || !prompt.trim() ? 0.45 : 1 }}>
            <Text style={{ color: C.bg, fontSize: SIZE.control, fontWeight: "600" }}>{busy ? "Generating…" : "Generate"}</Text>
          </Pressable>
        </View>
        {error ? <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 13, marginTop: 10 }}>{error}</Text> : null}
      </View>

      {jobs.length ? <View style={{ gap: 12, marginBottom: 16 }}>{jobs.map(j => <VideoJobCard key={j.id} job={j} />)}</View> : null}

      {images.length === 0 && jobs.length === 0 ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 40 }}><Logo size={44} color={C.watermark} /></View>
      ) : images.length === 0 ? null : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 10 }}>
          {images.map(img => (
            <View key={img.id} style={{ width: "48%", aspectRatio: shape(img.ratio), borderRadius: 16, overflow: "hidden", backgroundColor: C.surface }}>
              <Image source={{ uri: img.uri }} accessibilityLabel={img.prompt} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
              <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: 8, flexDirection: "row", justifyContent: "space-between", backgroundColor: "rgba(0,0,0,0.55)" }}>
                <Text style={{ color: C.ink, fontSize: 12 }}>Make video</Text><Text style={{ color: C.ink, fontSize: 12 }}>⋯</Text>
              </View>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
