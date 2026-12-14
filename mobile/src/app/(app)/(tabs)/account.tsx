import { useCallback, useState } from "react";
import { Alert, Linking, Platform, Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { BackBar, Body, Button, Card, ErrorText, Field, Screen, Title } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";

type AccountInfo = { account: { name: string; email: string; planName: string } | null; links: { terms: string | null; privacy: string | null; help: string | null } };

export default function Account() {
  const t = useTheme();
  const router = useRouter();
  const { user, signOut, forget } = useAuth();
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  useFocusEffect(useCallback(() => { api<AccountInfo>("/api/account").then(setInfo).catch(() => undefined); }, []));

  async function changePassword() {
    if (next.length < 12) { setError("Use at least 12 characters for the new password."); return; }
    setBusy(true); setError(""); setNote("");
    try { await api("/api/auth/password", { method: "POST", body: { current, next } }); setCurrent(""); setNext(""); setNote("Password changed. Your other devices were signed out."); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const confirm = (title: string, message: string, action: () => Promise<void>) => Alert.alert(title, message, [{ text: "Cancel", style: "cancel" }, { text: "Continue", onPress: () => void action() }]);
  const link = (label: string, url: string | null | undefined) => url ? <Text accessibilityRole="link" onPress={() => Linking.openURL(url)} style={{ color: t.accent, fontSize: 15, paddingVertical: 10 }}>{label}</Text> : null;

  const links = info?.links;

  return (
    <Screen narrow edges={["top", "left", "right", "bottom"]}>
      <BackBar style={{ paddingHorizontal: 0, paddingTop: 0, marginTop: -8 }} />
      <Title sub={user?.email}>Settings & account</Title>
      <Card style={{ marginBottom: 10 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
          <Text style={{ flexShrink: 1, color: t.ink, fontSize: 16, fontWeight: "700" }}>{user?.name ?? "Account"}</Text>
          <Text style={{ color: t.accent, fontSize: 16, fontWeight: "700" }}>{info?.account?.planName ?? "…"}</Text>
        </View>
        <Body muted style={{ marginTop: 4, fontSize: 13 }}>Plan changes are made on the A-Zee website.</Body>
      </Card>

      <Card style={{ marginBottom: 10, paddingVertical: 0 }}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: passwordOpen }} onPress={() => setPasswordOpen(open => !open)}
          style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 48 }}>
          <Text style={{ color: t.ink, fontSize: 16, fontWeight: "600" }}>Change password</Text>
          <Text style={{ color: t.muted, fontSize: 16 }}>{passwordOpen ? "\u25B2" : "\u25BC"}</Text>
        </Pressable>
        {passwordOpen ? (
          <View style={{ paddingBottom: 14 }}>
            <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" />
            <Field label="New password (12+ characters)" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" />
            <ErrorText>{error}</ErrorText>
            {note ? <Body muted style={{ marginBottom: 10 }}>{note}</Body> : null}
            <Button title="Change password" variant="outline" onPress={changePassword} busy={busy} disabled={!current || !next} />
          </View>
        ) : null}
      </Card>

      {Platform.OS === "android" ? (
        <View style={{ marginBottom: 10 }}>
          <Body muted style={{ marginBottom: 4 }}>AZLinqext</Body>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button title="Keyboard" variant="outline" onPress={() => router.push("/keyboard")} style={{ flex: 1 }} />
            <Button title="Autopilot" variant="outline" onPress={() => router.push("/autopilot")} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}

      {links?.terms || links?.privacy || links?.help ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 20 }}>
          {link("Terms of Service", links.terms)}{link("Privacy Policy", links.privacy)}{link("Help", links.help)}
        </View>
      ) : null}

      <View style={{ marginTop: "auto", paddingTop: 10, gap: 10 }}>
        <ErrorText>{signOutError}</ErrorText>
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button title="Sign out" variant="outline" style={{ flex: 1 }} onPress={() => confirm("Sign out?", "You'll need to sign in again on this device.", async () => { await signOut(); router.replace("/sign-in"); })} />
          <Button title="Sign out all" variant="outline" style={{ flex: 1 }} onPress={() => confirm("Sign out everywhere?", "Every device, including this one, will be signed out.", async () => {
            try { await api("/api/auth/logout-all", { method: "POST" }); await forget(); router.replace("/sign-in"); } catch (e) { setSignOutError((e as Error).message); }
          })} />
        </View>
        <Button title="Delete account…" variant="danger" onPress={() => router.push("/delete-account")} />
      </View>
    </Screen>
  );
}
