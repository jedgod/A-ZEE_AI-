import { useCallback, useEffect, useState } from "react";
import { AppState, PermissionsAndroid, Platform, Switch, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Body, Button, Card, ErrorText, Screen, Title } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { loadKeyboardChoices, saveKeyboardChoices, type KeyboardChoices } from "@/lib/storage";
import { connectKeyboard, getPlan, setReplyConsent, setTypingConsent, type Plan } from "@/lib/keyboard";
import { useTheme } from "@/lib/theme";
import { getStatus, keyboardSupported, openKeyboardSettings, showKeyboardPicker, type KeyboardStatus } from "../../../modules/azlinqext";

const TIER_LABEL = { free: "Basic", plus: "Plus", premium: "Premium" } as const;

/** Set up the AZLinqext keyboard: privacy choice, switching it on in Android, choosing it, trying it, and your plan. */
export default function KeyboardSetup() {
  const t = useTheme();
  const { user } = useAuth();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [status, setStatus] = useState<KeyboardStatus>({ enabled: false, selected: false, linked: false, linkedUserId: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mic, setMic] = useState(false);
  const [cached, setCached] = useState<KeyboardChoices | null>(null);
  const [draft, setDraft] = useState<KeyboardChoices | null>(null); // switched but not yet saved

  const refresh = useCallback(async () => {
    if (Platform.OS === "android") setMic(await PermissionsAndroid.check("android.permission.RECORD_AUDIO" as never).catch(() => false));
    setStatus(await getStatus().catch(() => status));
    try { setPlan(await getPlan()); setError(""); } catch (e) { setError((e as Error).message); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));
  // Coming back from Android's keyboard settings: check again.
  useEffect(() => {
    const sub = AppState.addEventListener("change", s => { if (s === "active") void refresh(); });
    return () => sub.remove();
  }, [refresh]);

  useEffect(() => { if (user) void loadKeyboardChoices(user.id).then(setCached); }, [user]);
  useEffect(() => {
    if (user && plan) void saveKeyboardChoices(user.id, { replies: plan.consent.replyAssist, typing: plan.consent.typing });
  }, [user, plan]);

  const saved: KeyboardChoices | null = plan ? { replies: plan.consent.replyAssist, typing: plan.consent.typing } : cached;
  const shown = draft ?? saved;
  const dirty = !!draft && !!saved && (draft.replies !== saved.replies || draft.typing !== saved.typing);
  const consented = saved?.replies === true;
  const linkedToMe = status.linked && status.linkedUserId === user?.id;

  async function save() {
    if (!user || !draft || !saved) return;
    setBusy(true); setError("");
    let failure = "";
    try {
      // Changing the first switch also resets "Suggest as I type" on the server, so it is sent second.
      if (draft.replies !== saved.replies) {
        await setReplyConsent(draft.replies, user.id);
        if (draft.typing) await setTypingConsent(true);
      } else await setTypingConsent(draft.typing);
      setDraft(null);
    } catch (e) { failure = (e as Error).message; }
    await refresh();
    if (failure) setError(failure);
    setBusy(false);
  }
  async function reconnect() {
    if (!user) return;
    setBusy(true); setError("");
    try { await connectKeyboard(user.id, user.name); await refresh(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function allowMic() {
    setError("");
    try { await PermissionsAndroid.request("android.permission.RECORD_AUDIO" as never, { title: "Microphone for AZLinqext", message: "Lets you tap Speak on the keyboard and say what to write. The microphone only opens when you tap Speak.", buttonPositive: "Allow", buttonNegative: "Not now" }); await refresh(); }
    catch (e) { setError((e as Error).message); }
  }
  const step = (n: number, done: boolean, title: string) => (
    <Text style={{ color: t.ink, fontSize: 16, fontWeight: "700", marginBottom: 6 }}>{done ? "✓ " : `${n}. `}{title}</Text>
  );

  if (!keyboardSupported) {
    return <Screen narrow><Title>AZLinqext keyboard</Title><Card><Body>The AZLinqext keyboard is available in the Android app. On this device you can use A-Zee's chat instead.</Body></Card></Screen>;
  }

  const usage = plan?.usage;
  const pct = usage && usage.limit ? Math.min(100, Math.round((usage.used / usage.limit) * 100)) : 0;

  return (
    <Screen narrow>
      <Title sub="Draft, fix and translate text in any app: messages, SMS/MMS, email, notes and more. You choose what to send, and you press send yourself.">AZLinqext keyboard</Title>
      <ErrorText>{error}</ErrorText>

      <Card style={{ marginBottom: 14 }}>
        {step(1, consented, "Your privacy")}
        <Body muted>When you tap a button such as <Text style={{ fontWeight: "700" }}>Suggest</Text>, <Text style={{ fontWeight: "700" }}>Rewrite</Text> or <Text style={{ fontWeight: "700" }}>Translate</Text>, the keyboard sends only the text you selected or typed to A-Zee. It never sends passwords, email addresses, web addresses or anything from fields that ask keyboards not to learn, and the keyboard never reads anything in the background. The keyboard never sends a message for you. (Autopilot is a separate feature that is off until you turn it on in the Autopilot screen.)</Body>
        <Body style={{ marginTop: 8 }}>{plan?.disclosure ?? "Your text is processed by A-Zee and by the external AI services A-Zee uses to write the result."}</Body>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12 }}>
          <Text style={{ color: t.ink, fontSize: 15, flex: 1, paddingRight: 12 }}>Let AZLinqext write, rewrite and translate text I choose</Text>
          <Switch accessibilityLabel="Allow AZLinqext to process text I choose with external AI services" value={shown?.replies === true} disabled={busy || !plan} onValueChange={replies => setDraft({ replies, typing: replies && shown?.typing === true })} trackColor={{ true: t.accent }} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 14, opacity: shown?.replies ? 1 : 0.5 }}>
          <Text style={{ color: t.ink, fontSize: 15, flex: 1, paddingRight: 12 }}>Suggest as I type</Text>
          <Switch accessibilityLabel="Suggest improved wording as I type" value={shown?.typing === true} disabled={busy || !plan || !shown?.replies} onValueChange={typing => setDraft({ replies: true, typing })} trackColor={{ true: t.accent }} />
        </View>
        <Button title={dirty ? "Save" : saved ? "Saved \u2713" : "Loading\u2026"} variant={dirty ? "primary" : "outline"} onPress={() => void save()} busy={busy} disabled={!dirty || !plan} style={{ marginTop: 12 }} />
        <Body muted style={{ marginTop: 10 }}>Off by default. When on, the keyboard pauses about 1.5 seconds after you type (at least 15 characters, and never in private fields) and offers one improved version of what you wrote, which you tap to use. This sends the text you are typing to A-Zee, so it is a separate choice. Each suggestion counts as a reply (up to {plan?.typing.dailyCap ?? 20} a day on your plan), and you can hide the whole bar from the keyboard.</Body>
        <Body muted style={{ marginTop: 8 }}>You can turn this off any time. Saving with it off disconnects the keyboard. Deleting your account removes everything.</Body>
      </Card>

      <Card style={{ marginBottom: 14, opacity: consented ? 1 : 0.5 }}>
        {step(2, status.enabled, "Turn the keyboard on")}
        <Body muted>Android needs you to switch AZLinqext on once. Find AZLinqext in the list and turn it on.</Body>
        <Button title={status.enabled ? "Open keyboard settings" : "Turn on AZLinqext"} variant={status.enabled ? "outline" : "primary"} onPress={() => void openKeyboardSettings()} disabled={!consented} style={{ marginTop: 10 }} />
      </Card>

      <Card style={{ marginBottom: 14, opacity: consented && status.enabled ? 1 : 0.5 }}>
        {step(3, status.selected, "Choose it when you type")}
        <Body muted>Pick AZLinqext from the keyboard list. You can switch back with the globe key on the keyboard.</Body>
        <Button title="Choose keyboard" variant="outline" onPress={() => void showKeyboardPicker()} disabled={!consented || !status.enabled} style={{ marginTop: 10 }} />
        <Button title={dirty ? "Save" : saved ? "Saved ✓" : "Loading…"} variant={dirty ? "primary" : "outline"} onPress={() => void save()} busy={busy} disabled={!dirty || !plan} style={{ marginTop: 10 }} />
      </Card>

      <Card style={{ marginBottom: 14 }}>
        {step(4, linkedToMe, "Connected to your account")}
        <Body muted>{linkedToMe ? "The keyboard is signed in with its own limited key. It can write replies and nothing else, and it stops working when you sign out of A-Zee." : consented ? "The keyboard isn't connected yet." : "Connects when you save with AI replies on."}</Body>
        {consented && !linkedToMe ? <Button title="Connect keyboard" onPress={reconnect} busy={busy} style={{ marginTop: 10 }} /> : null}
      </Card>

      <Card style={{ marginBottom: 14, opacity: consented ? 1 : 0.5 }}>
        {step(5, mic, "Speak instructions (optional)")}
        <Body muted>Tap <Text style={{ fontWeight: "700" }}>Speak</Text> on the keyboard and say what you want, for example "tell Sam I'll be ten minutes late", or select some text and say "make it more polite". You see the result first and tap it to use it. The microphone opens only when you tap Speak, listens once and closes.</Body>
        <Body muted style={{ marginTop: 8 }}>Your phone's speech service (usually Google's) turns your voice into text. A-Zee never receives or keeps the audio; only the text of what you said is sent to A-Zee and its AI services, like typed text.</Body>
        <Button title={mic ? "Microphone allowed" : "Allow microphone"} variant={mic ? "outline" : "primary"} onPress={() => void allowMic()} disabled={!consented || mic} style={{ marginTop: 10 }} />
      </Card>

      {consented && status.selected && linkedToMe ? (
        <Card style={{ marginBottom: 14 }}>
          <Text style={{ color: t.ink, fontSize: 16, fontWeight: "700", marginBottom: 6 }}>Where it works</Text>
          <Body muted>The AI bar appears in every app. Open one, tap a text box, and pick AZLinqext from the keyboard icon if it isn't already showing. It stays off in password, email-address, web-address and name fields, and inside this app, where AZLinqext is just a plain keyboard.</Body>
          <Body muted style={{ marginTop: 8 }}>Type your message, tap a button such as Fix grammar, or tap Speak and say what you want, then tap the result to use it. It goes into the box. Nothing is sent until you send it.</Body>
        </Card>
      ) : null}

      <Card style={{ marginBottom: 14 }}>
        <Text style={{ color: t.ink, fontSize: 16, fontWeight: "700", marginBottom: 6 }}>Your plan</Text>
        {plan ? (
          <>
            <Text style={{ color: t.ink, fontSize: 20, fontWeight: "700" }}>{plan.plan} <Text style={{ color: t.muted, fontSize: 14, fontWeight: "500" }}>· {TIER_LABEL[plan.tier]} replies</Text></Text>
            <View accessibilityRole="progressbar" accessibilityLabel={usage?.limit ? `${usage.used} of ${usage.limit} replies used this month` : "Unlimited replies"} style={{ height: 8, borderRadius: 4, backgroundColor: t.line, marginTop: 10, overflow: "hidden" }}>
              <View style={{ width: `${usage?.limit ? pct : 0}%`, height: 8, backgroundColor: pct > 90 ? t.danger : t.accent }} />
            </View>
            <Body muted style={{ marginTop: 6 }}>{usage?.limit ? `${usage.remaining} of ${usage.limit} left this month` : "Unlimited this month"}{usage ? ` · resets ${new Date(usage.resetsAt).toLocaleDateString()}` : ""}</Body>
            <Body muted style={{ marginTop: 4 }}>Keyboard requests have their own allowance. They don't use your chat messages.</Body>
            <Body muted style={{ marginTop: 10 }}>
              {plan.features.modes.length} tools ({plan.features.modes.join(", ")}) · {plan.features.variants} {plan.features.variants === 1 ? "result" : "results"} at a time · {plan.features.tones.length} tones
            </Body>
            {plan.tier !== "premium" ? <Body muted style={{ marginTop: 6 }}>Higher plans add more tools (translate, summarize), more results at a time, more tones and longer text. Plans are managed on the A-Zee website.</Body> : null}
          </>
        ) : <Body muted>Loading…</Body>}
      </Card>
    </Screen>
  );
}
