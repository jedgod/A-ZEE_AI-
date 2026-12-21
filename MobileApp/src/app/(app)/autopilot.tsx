import { useCallback, useEffect, useState } from "react";
import { Alert, AppState, Linking, PermissionsAndroid, Platform, Pressable, Share, Text, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Body, Button, Card, ErrorText, Screen, Title } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getPlan, type Plan } from "@/lib/keyboard";
import { useTheme } from "@/lib/theme";
import {
  clearAutopilotLog, composeText, getAutopilot, getAutopilotLog, getInboxPreview, getStatus, keyboardSupported, openAppInfo, openNotificationAccess, setAutopilot, summarizeInbox,
  type Autopilot, type AutopilotLogEntry, type AutopilotMode,
} from "../../../modules/azlinqext";

const MODES: { key: AutopilotMode; title: string; sub: string }[] = [
  { key: "off", title: "Off", sub: "AZLinqext reads nothing and drafts nothing." },
  { key: "selected", title: "Draft for selected conversations", sub: "It drafts replies only for the conversations you list below." },
  { key: "draft", title: "Draft for all conversations", sub: "It drafts a reply for every one-to-one message in any app: chats, SMS/MMS, email and anything else you can reply to from a notification. Group chats are skipped. You approve each one." },
  { key: "auto", title: "Reply automatically (no approval)", sub: "Same conversations, but a reply that passes the safety checks is sent for you after a short undo time. Anything that doesn't pass becomes a draft for you to review." },
];
const QUIET = [{ s: -1, e: -1, label: "Off" }, { s: 1320, e: 420, label: "10 pm to 7 am" }, { s: 1380, e: 360, label: "11 pm to 6 am" }, { s: 1260, e: 480, label: "9 pm to 8 am" }];
const UNDO = [{ n: 0, label: "Send at once" }, { n: 15, label: "15 seconds" }, { n: 30, label: "30 seconds" }, { n: 60, label: "1 minute" }];
const INTERVALS = [{ m: 0, label: "Off" }, { m: 1, label: "Every 1 min" }, { m: 5, label: "About 5 min" }, { m: 15, label: "About 15 min" }, { m: 30, label: "About 30 min" }, { m: 60, label: "About 1 hr" }, { m: 120, label: "About 2 hr" }, { m: 240, label: "About 4 hr" }];
type SettingsDraft = Partial<Pick<Autopilot, "mode" | "defaultKind" | "contacts" | "digestMinutes" | "neverAuto" | "quietStart" | "quietEnd" | "undoSeconds">>;
const LABEL: Record<string, string> = { drafted: "Draft ready", handed: "Reply handed to app", sent: "Sent automatically", dismissed: "Dismissed", skipped: "Skipped", error: "Problem" };

/** Autopilot is a draft-and-review assistant: it writes replies and you decide what is sent, from the review screen. */
export default function AutopilotScreen() {
  const t = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const [ap, setAp] = useState<Autopilot | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [linked, setLinked] = useState(false);
  const [log, setLog] = useState<AutopilotLogEntry[]>([]);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [newKind, setNewKind] = useState<"friend" | "professional">("friend");
  const [previews, setPreviews] = useState<{ sender: string; text: string }[] | null>(null);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState("");
  const [kind, setKind] = useState<"email" | "message">("email");
  const [tone, setTone] = useState<"professional" | "casual">("professional");
  const [notes, setNotes] = useState("");
  const [composed, setComposed] = useState("");
  const [never, setNever] = useState("");
  const [draft, setDraft] = useState<SettingsDraft>({});
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setAp(await getAutopilot()); setLog(await getAutopilotLog());
      const s = await getStatus(); setLinked(s.linked && s.linkedUserId === user?.id);
      setPlan(await getPlan().catch(() => null));
    } catch (e) { setError((e as Error).message); }
  }, [user?.id]);
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  useEffect(() => { const sub = AppState.addEventListener("change", s => { if (s === "active") void refresh(); }); return () => sub.remove(); }, [refresh]);

  if (!keyboardSupported) return <Screen narrow edges={["left", "right"]}><Title>Autopilot</Title><Card><Body>Autopilot works in the Android app.</Body></Card></Screen>;
  if (!ap) return <Screen narrow edges={["left", "right"]}><Title>Autopilot</Title><ErrorText>{error}</ErrorText><Body muted>Loading…</Body></Screen>;

  const ready = plan?.consent.replyAssist === true && linked;
  const on = ap.mode !== "off";
  const save = async (change: Parameters<typeof setAutopilot>[0]) => { setError(""); try { await setAutopilot(change); await refresh(); } catch (e) { setError((e as Error).message); } };
  // Settings are edited as a draft and only applied when Save is tapped. Pause/Resume is an action and applies at once.
  const cur = { ...ap, ...draft };
  const dirty = (Object.keys(draft) as (keyof SettingsDraft)[]).some(k => JSON.stringify(draft[k]) !== JSON.stringify(ap[k]));
  const edit = (change: SettingsDraft) => setDraft(d => ({ ...d, ...change }));
  async function saveDraft() {
    setSaving(true);
    try { if (await applyDraft()) setDraft({}); } finally { setSaving(false); }
  }
  async function applyDraft(): Promise<boolean> {
    const change: Parameters<typeof setAutopilot>[0] = { ...draft };
    if (draft.mode !== undefined && draft.mode !== ap!.mode) {
      if (!(await confirmMode(draft.mode))) return false;
      change.paused = false;
    }
    await save(change);
    return true;
  }
  const chooseMode = (mode: AutopilotMode) => {
    if (mode !== "off" && !ready) { setError("First turn on AI replies and connect the keyboard (AZLinqext keyboard screen)."); return; }
    setError(""); edit({ mode });
  };

  async function confirmMode(mode: AutopilotMode): Promise<boolean> {
    if (mode === "auto") {
      const agreed = await new Promise<boolean>(resolve => Alert.alert("Send replies without asking you?",
        "AZLinqext will write and send replies to one-to-one messages for you, in any app, without showing them to you first. It never answers group chats, codes, passwords, money or health topics, one-way alerts or short-code senders, never sends a reply that adds details the other person didn't mention, and sends at most one reply per conversation a minute and 30 a day. Each reply waits for your undo time first, and never goes to your never list or during quiet hours. Everything it sends is listed in the activity log below, which stays on this phone for 30 days. Pause or switch it off here at any time.",
        [{ text: "Cancel", style: "cancel", onPress: () => resolve(false) }, { text: "Turn on automatic replies", style: "destructive", onPress: () => resolve(true) }], { cancelable: true, onDismiss: () => resolve(false) }));
      if (!agreed) return false;
    }
    if (mode !== "off" && Platform.OS === "android" && Platform.Version >= 33) await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS" as never).catch(() => null);
    return true;
  }
  const addContact = () => {
    const n = name.trim();
    if (!n) return;
    if (cur.contacts.some(c => c.name.toLowerCase() === n.toLowerCase())) { setName(""); return; }
    setName(""); edit({ contacts: [...cur.contacts, { name: n, kind: newKind }] });
  };
  const addNever = () => {
    const n = never.trim();
    setNever("");
    if (n && !cur.neverAuto.some(x => x.toLowerCase() === n.toLowerCase())) edit({ neverAuto: [...cur.neverAuto, n] });
  };
  const saveBar = (
    <View style={{ marginTop: 12 }}>
      <Button title={dirty ? "Save" : "Saved ✓"} variant={dirty ? "primary" : "outline"} onPress={() => void saveDraft()} busy={saving} disabled={!dirty} />
      {dirty ? <Button title="Discard changes" variant="ghost" onPress={() => setDraft({})} /> : null}
    </View>
  );
  async function showPreviews() { setBusy("prev"); setError(""); setSummary(""); try { setPreviews(await getInboxPreview()); } catch (e) { setError((e as Error).message); } finally { setBusy(""); } }
  async function summarize() {
    setBusy("sum"); setError("");
    try { const r = await summarizeInbox(); setSummary(r.text + (r.ai ? "" : "\n\n(Plain list. A written summary needs the Plus plan.)")); setPreviews(null); } catch (e) { setError((e as Error).message); } finally { setBusy(""); }
  }
  async function compose() { setBusy("compose"); setError(""); try { setComposed(await composeText({ notes, kind, tone })); } catch (e) { setError((e as Error).message); } finally { setBusy(""); } }
  const openMail = () => {
    const m = /^subject:\s*(.+)\n+([\s\S]*)$/i.exec(composed);
    Linking.openURL(`mailto:?subject=${encodeURIComponent(m?.[1] ?? "")}&body=${encodeURIComponent(m?.[2] ?? composed)}`).catch(() => setError("No email app found. Use Copy or share instead."));
  };

  const chip = (label: string, selected: boolean, onPress: () => void, key?: string) => (
    <Pressable key={key ?? label} accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
      style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: selected ? t.accent : t.line, backgroundColor: selected ? t.accent : "transparent", marginRight: 6, marginBottom: 6 }}>
      <Text style={{ color: selected ? t.accentInk : t.ink, fontSize: 13, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
  const heading = (s: string) => <Text style={{ color: t.ink, fontSize: 16, fontWeight: "700", marginBottom: 6 }}>{s}</Text>;
  const row = (label: string, ok: boolean, okText: string, noText: string) => (
    <View style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 }}>
      <Text style={{ color: t.ink, fontSize: 15 }}>{label}</Text>
      <Text style={{ color: ok ? t.accent : t.danger, fontSize: 15, fontWeight: "600" }}>{ok ? `✓ ${okText}` : noText}</Text>
    </View>
  );

  return (
    <Screen narrow edges={["left", "right"]}>
      <Text style={{ color: t.muted, fontSize: 13, marginBottom: 10 }}>{ap.mode === "auto" ? "Automatic replies are ON: safe replies are sent for you, and everything is logged below. Anything unsafe becomes a draft." : "AZLinqext writes drafts. You review each one and decide what is sent."}</Text>
      <ErrorText>{error}</ErrorText>

      {!ready ? (
        <Card style={{ marginBottom: 14 }}>
          {heading("First: connect the keyboard")}
          <Body muted>Autopilot uses the same A-Zee connection and privacy choice as the AZLinqext keyboard. Turn on AI replies there first.</Body>
          <Button title="Open AZLinqext keyboard" variant="outline" onPress={() => router.push("/keyboard")} style={{ marginTop: 10 }} />
        </Card>
      ) : null}

      <Card style={{ marginBottom: 14, opacity: ready ? 1 : 0.5 }}>
        {heading("Autopilot mode")}
        {MODES.map(m => {
          const sel = cur.mode === m.key;
          return (
            <Pressable key={m.key} accessibilityRole="radio" accessibilityState={{ selected: sel }} onPress={() => chooseMode(m.key)} style={{ flexDirection: "row", paddingVertical: 8 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: sel ? t.accent : t.line, alignItems: "center", justifyContent: "center", marginRight: 12, marginTop: 1 }}>
                {sel ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: t.accent }} /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.ink, fontSize: 15, fontWeight: "600" }}>{m.title}</Text>
                <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>{m.sub}</Text>
              </View>
            </Pressable>
          );
        })}
        <Body muted style={{ marginTop: 6 }}>{ap.mode === "auto" ? "Safe replies are sent without asking. Drafts that fail a safety check still open for review." : "Every draft opens for review. Nothing is sent unless you tap Send, or you choose automatic replies."} It checks your notifications every 30 seconds, in any messaging or email app, and drafts a reply for every conversation still waiting for one. A message you have read or answered is skipped. Automatic replies only go out for messages under 12 hours old; older ones become drafts.</Body>
        {on ? (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12 }}>
            <Text style={{ color: ap.paused ? t.danger : t.ink, fontSize: 15, fontWeight: "700", flex: 1 }}>{ap.paused ? "Paused" : ap.mode === "auto" ? "Automatic replies active" : "Drafting active"}</Text>
            <Button title={ap.paused ? "Resume" : "Pause"} variant="outline" onPress={() => void save({ paused: !ap.paused })} style={{ minHeight: 40, paddingVertical: 8 }} />
          </View>
        ) : null}
        {on && ap.paused ? <Body muted style={{ marginTop: 4 }}>No new drafts or check-in reminders while paused. Writing below still works.</Body> : null}
        {on && !ap.paused ? <Body muted style={{ marginTop: 4 }}>While on, it re-checks your notifications every 30 seconds.</Body> : null}
        {saveBar}
      </Card>

      {on ? (
        <Card style={{ marginBottom: 14 }}>
          {heading("Message access")}
          {row("Android permission", ap.notificationAccess, "Granted", "Not granted")}
          {row("Listener", ap.listenerConnected, "Connected", ap.notificationAccess ? "Not connected" : "Off")}
          <Body muted style={{ marginTop: 6 }}>Works with any app that shows a message or email notification, or lets you reply from it, including {ap.apps.join(", ")}. One-way alerts such as banking and promotions are not read.</Body>
          <Body muted style={{ marginTop: 6 }}>AZLinqext works from message notifications, so it may only see a preview of long messages. Android can disconnect the listener even after you grant access. If it says Not connected, switch access off and on again.</Body>
          <Button title="Manage access" variant={ap.notificationAccess ? "outline" : "primary"} onPress={() => void openNotificationAccess()} style={{ marginTop: 10 }} />
          {!ap.notificationAccess ? <Button title="Switch greyed out? Open App info" variant="ghost" onPress={() => void openAppInfo()} /> : null}
        </Card>
      ) : null}

      <Card style={{ marginBottom: 14 }}>
        {heading("Conversations and tone")}
        <Body muted style={{ marginBottom: 8 }}>Tone for conversations not on your list:</Body>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          {chip("Friendly", cur.defaultKind === "friend", () => edit({ defaultKind: "friend" }))}
          {chip("Professional", cur.defaultKind === "professional", () => edit({ defaultKind: "professional" }))}
        </View>
        <Body muted style={{ marginVertical: 8 }}>Selected conversations are matched by the chat's name, in any app. Two chats with the same name can't be told apart, so use "all conversations" if that could happen.</Body>
        {cur.contacts.map(c => (
          <View key={c.name} style={{ paddingVertical: 6 }}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Text style={{ color: t.ink, fontSize: 15, flex: 1 }}>{c.name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${c.name}`} onPress={() => edit({ contacts: cur.contacts.filter(x => x.name !== c.name) })} style={{ padding: 8 }}><Text style={{ color: t.danger, fontSize: 16 }}>✕</Text></Pressable>
            </View>
            <View style={{ flexDirection: "row" }}>
              {chip("Friendly", c.kind === "friend", () => edit({ contacts: cur.contacts.map(x => x.name === c.name ? { ...x, kind: "friend" } : x) }), `f-${c.name}`)}
              {chip("Professional", c.kind === "professional", () => edit({ contacts: cur.contacts.map(x => x.name === c.name ? { ...x, kind: "professional" } : x) }), `p-${c.name}`)}
            </View>
          </View>
        ))}
        <TextInput accessibilityLabel="Conversation name" value={name} onChangeText={setName} onSubmitEditing={addContact} placeholder="Chat name, exactly as shown" placeholderTextColor={t.muted}
          style={{ color: t.ink, backgroundColor: t.card, borderColor: t.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, marginTop: 6 }} />
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }}>
          {chip("Friendly", newKind === "friend", () => setNewKind("friend"), "nf")}{chip("Professional", newKind === "professional", () => setNewKind("professional"), "np")}
          <View style={{ flex: 1 }} /><Button title="Add" variant="outline" onPress={addContact} style={{ minHeight: 40, paddingVertical: 8 }} />
        </View>
        {saveBar}
      </Card>

      <Card style={{ marginBottom: 14 }}>
        {heading("Check-in reminders")}
        <Body muted style={{ marginBottom: 8 }}>A reminder that drafts or messages are waiting. Android may delay it a little to save battery. The lock screen only says "You have drafts to review".</Body>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{INTERVALS.map(i => chip(i.label, cur.digestMinutes === i.m, () => edit({ digestMinutes: i.m })))}</View>
        {saveBar}
      </Card>

      <Card style={{ marginBottom: 14 }}>
        {heading("Safety rules for automatic replies")}
        <Body muted style={{ marginBottom: 8 }}>These only change automatic replies. Anything they hold back becomes a draft for you to review.</Body>
        <Text style={{ color: t.ink, fontSize: 14, fontWeight: "700", marginBottom: 4 }}>Never reply automatically to</Text>
        {cur.neverAuto.length === 0 ? <Body muted>Nobody yet.</Body> : null}
        {cur.neverAuto.map(n => (
          <View key={n} style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={{ color: t.ink, fontSize: 15, flex: 1 }}>{n}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${n}`} onPress={() => edit({ neverAuto: cur.neverAuto.filter(x => x !== n) })} style={{ padding: 8 }}><Text style={{ color: t.danger, fontSize: 16 }}>✕</Text></Pressable>
          </View>
        ))}
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 6 }}>
          <TextInput accessibilityLabel="Name to never reply to automatically" value={never} onChangeText={setNever} onSubmitEditing={addNever} placeholder="Chat name, exactly as shown" placeholderTextColor={t.muted}
            style={{ flex: 1, color: t.ink, backgroundColor: t.card, borderColor: t.line, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, marginRight: 8 }} />
          <Button title="Add" variant="outline" onPress={addNever} style={{ minHeight: 40, paddingVertical: 8 }} />
        </View>
        <Text style={{ color: t.ink, fontSize: 14, fontWeight: "700", marginTop: 14, marginBottom: 6 }}>Quiet hours (no automatic replies)</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{QUIET.map(q => chip(q.label, cur.quietStart === q.s && cur.quietEnd === q.e, () => edit({ quietStart: q.s, quietEnd: q.e })))}</View>
        <Text style={{ color: t.ink, fontSize: 14, fontWeight: "700", marginTop: 8, marginBottom: 6 }}>Time to undo before an automatic reply is sent</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{UNDO.map(u => chip(u.label, cur.undoSeconds === u.n, () => edit({ undoSeconds: u.n })))}</View>
        <Body muted style={{ marginTop: 4 }}>A notification with an Undo button shows during this time. Undo stops the reply and keeps it as a draft.</Body>
        {saveBar}
      </Card>

      <Card style={{ marginBottom: 14 }}>
        {heading("Summarize now")}
        <Body muted>Summarizes the messages AZLinqext has seen since you turned drafting on. You see exactly what would be sent before anything leaves your phone.</Body>
        <Button title="Review messages to summarize" variant="outline" onPress={showPreviews} busy={busy === "prev"} disabled={!ready || !on} style={{ marginTop: 10 }} />
        {previews ? (
          <View style={{ marginTop: 10 }}>
            {previews.length === 0 ? <Body muted>No messages to summarize yet.</Body> : (
              <>
                {previews.map((p, i) => <Text key={i} style={{ color: t.ink, fontSize: 14, marginBottom: 4 }}><Text style={{ fontWeight: "700" }}>{p.sender}: </Text>{p.text}</Text>)}
                <Body muted style={{ marginVertical: 6 }}>These names and previews will be sent to A-Zee and its AI services to write the summary.</Body>
                <Button title="Send these to A-Zee's AI and summarize" onPress={summarize} busy={busy === "sum"} />
              </>
            )}
          </View>
        ) : null}
        {summary ? <Text selectable style={{ color: t.ink, fontSize: 14, lineHeight: 20, marginTop: 10 }}>{summary}</Text> : null}
      </Card>

      <Card style={{ marginBottom: 14, opacity: ready ? 1 : 0.5 }}>
        {heading("Write")}
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{chip("Email", kind === "email", () => setKind("email"))}{chip("Text message", kind === "message", () => setKind("message"))}</View>
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{chip("Professional", tone === "professional", () => setTone("professional"), "tp")}{chip("Friendly", tone === "casual", () => setTone("casual"), "tc")}</View>
        <TextInput accessibilityLabel="What should it say" multiline value={notes} onChangeText={setNotes} placeholder="Say what it should cover, e.g. thank Dr. Mensah for Tuesday's meeting and ask for the report by Friday" placeholderTextColor={t.muted}
          style={{ minHeight: 80, textAlignVertical: "top", color: t.ink, backgroundColor: t.card, borderColor: t.line, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 15, marginTop: 6 }} />
        <Button title="Generate draft" onPress={compose} busy={busy === "compose"} disabled={!ready || notes.trim().length < 3} style={{ marginTop: 10 }} />
        {composed ? (
          <>
            <TextInput accessibilityLabel="Draft (editable)" multiline value={composed} onChangeText={setComposed}
              style={{ color: t.ink, backgroundColor: t.card, borderColor: t.line, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 15, marginTop: 10, textAlignVertical: "top" }} />
            <Body muted style={{ marginTop: 6 }}>Edit it above, then copy or open it in an app. You send it yourself.</Body>
            <View style={{ flexDirection: "row", marginTop: 8, gap: 8 }}>
              <Button title="Copy or share" variant="outline" onPress={() => void Share.share({ message: composed })} style={{ flex: 1 }} />
              {kind === "email" ? <Button title="Open in email app" onPress={openMail} style={{ flex: 1 }} /> : null}
            </View>
          </>
        ) : null}
        <Body muted style={{ marginTop: 8 }}>It only uses the facts you give it. The text you type here is sent to A-Zee's AI to write the draft.</Body>
      </Card>

      <Card style={{ marginBottom: 14 }}>
        {heading("Your privacy")}
        <Body muted>On your phone: your Autopilot settings and an activity list (who a draft was for, what happened, and the text of replies it sent for you, never the messages you received). The activity list stays on this phone, is left out of Android backups, and entries are deleted after 30 days. Message previews and drafts are held in memory only. A draft is cleared when you send or dismiss it. Choosing Off clears all drafts and previews. Clear on the activity list also clears previews. Android ending the app clears everything.</Body>
        <Body muted style={{ marginTop: 8 }}>Sent to A-Zee: for each draft, the text of the message you received (not the sender's name), so its AI can write a reply. For a summary, the names and previews you approve above. Messages that look like codes, passwords, money, legal, medical or emergencies are never sent. A-Zee keeps the finished draft for a short time so a retry isn't counted twice.</Body>
        <Body muted style={{ marginTop: 8 }}>Stopping the screen doesn't stop drafting. Pause, or choose Off, to stop it, and switch off notification access in Android to remove the listener entirely.</Body>
      </Card>

      <Card style={{ marginBottom: 24 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          {heading("Activity")}
          {log.length ? <Pressable accessibilityRole="button" onPress={() => void clearAutopilotLog().then(refresh)}><Text style={{ color: t.accent, fontSize: 14 }}>Clear</Text></Pressable> : null}
        </View>
        {log.length === 0 ? <Body muted>Nothing yet.</Body> : log.slice(0, 30).map((e, i) => (
          <View key={`${e.t}-${i}`} style={{ paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: t.line }}>
            <Text style={{ color: t.ink, fontSize: 14, fontWeight: "600" }}>{LABEL[e.action] ?? e.action} · {e.sender}</Text>
            <Text style={{ color: t.muted, fontSize: 12, marginTop: 2 }}>{new Date(e.t).toLocaleString()}{e.note ? ` · ${e.note}` : ""}</Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
