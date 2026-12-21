import type { ReactNode } from "react";
import { Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { usePrefs, setPrefs, type KeyboardAppearance } from "@/lib/prefs";
import { useTheme, type Theme } from "@/lib/theme";

// Keyboard, Autopilot and Dictation settings. The choices are the same on iOS and Android and are saved by lib/prefs.
// The Keyboard section is deliberately styled per platform: iOS gets an inset grouped list with a segmented
// control (like Settings), Android gets a roomier Material-style card with a radio list and a keyboard-settings shortcut.

const ios = Platform.OS === "ios";

function ToggleRow({ t, title, sub, value, onChange, last }: { t: Theme; title: string; sub: string; value: boolean; onChange: (v: boolean) => void; last?: boolean }) {
  return (
    <View style={{
      flexDirection: "row", alignItems: "center", gap: 12, minHeight: ios ? 52 : 64, paddingVertical: ios ? 8 : 12,
      ...(ios && !last ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line } : null),
    }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.ink, fontSize: ios ? 16 : 16, fontWeight: ios ? "400" : "500" }}>{title}</Text>
        <Text style={{ color: t.muted, fontSize: 12.5, lineHeight: 17, marginTop: 2 }}>{sub}</Text>
      </View>
      <Switch accessibilityLabel={title} value={value} onValueChange={onChange}
        trackColor={{ false: undefined, true: ios ? "#34c759" : t.accent }} thumbColor={!ios && value ? t.accentInk : undefined} />
    </View>
  );
}

function Section({ t, title, children, note }: { t: Theme; title: string; children: ReactNode; note?: string }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text accessibilityRole="header" style={ios
        ? { color: t.muted, fontSize: 12.5, letterSpacing: 0.4, textTransform: "uppercase", marginLeft: 14, marginBottom: 6 }
        : { color: t.accent, fontSize: 14, fontWeight: "700", marginLeft: 4, marginBottom: 8 }}>{title}</Text>
      <View style={{
        backgroundColor: t.card, borderColor: t.line, borderWidth: StyleSheet.hairlineWidth * 2,
        borderRadius: ios ? 10 : 20, paddingHorizontal: ios ? 14 : 16, paddingVertical: ios ? 0 : 4,
      }}>{children}</View>
      {note ? <Text style={{ color: t.muted, fontSize: 12.5, lineHeight: 17, marginTop: 6, marginHorizontal: ios ? 14 : 4 }}>{note}</Text> : null}
    </View>
  );
}

const LOOKS: { key: KeyboardAppearance; label: string }[] = [{ key: "system", label: "Match phone" }, { key: "light", label: "Light" }, { key: "dark", label: "Dark" }];

/** iOS only: the keyboard's own look, as a segmented control. */
function AppearancePicker({ t }: { t: Theme }) {
  const { keyboardAppearance } = usePrefs();
  return (
    <View style={{ paddingVertical: 10 }}>
      <Text style={{ color: t.ink, fontSize: 16, marginBottom: 8 }}>Keyboard appearance</Text>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", backgroundColor: t.bg, borderRadius: 9, padding: 2 }}>
        {LOOKS.map(o => {
          const on = keyboardAppearance === o.key;
          return (
            <Pressable key={o.key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setPrefs({ keyboardAppearance: o.key })}
              style={{ flex: 1, alignItems: "center", paddingVertical: 7, borderRadius: 7, backgroundColor: on ? t.card : "transparent", borderWidth: on ? StyleSheet.hairlineWidth * 2 : 0, borderColor: t.line }}>
              <Text style={{ color: t.ink, fontSize: 13.5, fontWeight: on ? "600" : "400" }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Shortcut({ t, label, onPress }: { t: Theme; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: 48, justifyContent: "center", ...(ios ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line } : null) }}>
      <Text style={{ color: t.accent, fontSize: 15, fontWeight: ios ? "400" : "600" }}>{label}{ios ? "  ›" : ""}</Text>
    </Pressable>
  );
}

export function InputSettings() {
  const t = useTheme();
  const router = useRouter();
  const p = usePrefs();
  return (
    <View>
      <Section t={t} title="Keyboard" note={ios
        ? "These apply to the chat box. Appearance changes the look of the iOS keyboard itself."
        : "These apply to the chat box. Your Android keyboard app still controls its own theme."}>
        <ToggleRow t={t} title="Auto-correct" sub="Fix spelling as you type" value={p.autoCorrect} onChange={v => setPrefs({ autoCorrect: v })} />
        <ToggleRow t={t} title="Auto-capitalize" sub="Start sentences with a capital letter" value={p.autoCapitalize} onChange={v => setPrefs({ autoCapitalize: v })} />
        <ToggleRow t={t} title="Return key sends" sub="Off: Return adds a new line" value={p.returnSends} onChange={v => setPrefs({ returnSends: v })} last={!ios} />
        {ios ? <AppearancePicker t={t} /> : null}
        {Platform.OS === "android" ? <Shortcut t={t} label="AZLinqext keyboard setup" onPress={() => router.push("/keyboard")} /> : null}
        <Shortcut t={t} label={ios ? "Open A-Zee in iOS Settings" : "Open Android keyboard settings"}
          onPress={() => { if (ios) void Linking.openSettings(); else void Linking.sendIntent("android.settings.INPUT_METHOD_SETTINGS").catch(() => Linking.openSettings()); }} />
      </Section>

      <Section t={t} title="Dictation" note="Dictation turns your speech into text in the chat box using your phone's speech service.">
        <ToggleRow t={t} title="Dictation" sub="Show the microphone button in chat" value={p.dictation} onChange={v => setPrefs({ dictation: v, ...(v ? null : { autoSendDictation: false }) })} last />
      </Section>

      <Section t={t} title="Autopilot" note="Autopilot sends for you only after you stop dictating. You always see the message appear first.">
        <ToggleRow t={t} title="Send after dictation" sub={p.dictation ? "Send the message when you stop speaking" : "Turn Dictation on to use this"} value={p.dictation && p.autoSendDictation} onChange={v => setPrefs({ autoSendDictation: v })} last={!ios} />
        {Platform.OS === "android"
          ? <Shortcut t={t} label="AZLinqext keyboard and reply autopilot" onPress={() => router.push("/autopilot")} />
          : <Text style={{ color: t.muted, fontSize: 12.5, lineHeight: 17, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }}>Drafting replies to other apps' notifications and the AZLinqext keyboard are Android-only: iOS doesn't let an app do either.</Text>}
      </Section>
    </View>
  );
}
