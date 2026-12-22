import { useState } from "react";
import { Alert, Text, View } from "react-native";
import { useRouter } from "expo-router";
import RevenueCatUI from "react-native-purchases-ui";
import { Body, Button, Card, ErrorText, Loading, Screen, Title } from "@/components/ui";
import { api } from "@/lib/api";
import { usePurchases } from "@/lib/purchases";
import { useTheme } from "@/lib/theme";

const date = (value: string | null) => value ? new Date(value).toLocaleDateString(undefined, { dateStyle: "long" }) : null;

/** Subscription screen: the RevenueCat paywall for people without azee_pro; status, restore and Customer Center for subscribers. */
export default function Subscription() {
  const t = useTheme();
  const router = useRouter();
  const { available, loading, pro, restore, refresh } = usePurchases();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (loading) return <Screen><Loading /></Screen>;
  if (!available) {
    return (
      <Screen narrow>
        <Title>Subscription</Title>
        <Body muted>Subscriptions aren’t available in this build. You can change your plan on the A-Zee website.</Body>
      </Screen>
    );
  }

  // The server learns about the purchase from RevenueCat's webhook, a moment after the store confirms it.
  const done = async () => { await refresh().catch(() => undefined); await api("/api/account").catch(() => undefined); };

  async function onRestore() {
    setBusy(true); setError("");
    try {
      const info = await restore();
      Alert.alert(info.entitlements.active.azee_pro ? "Subscription restored" : "Nothing to restore", info.entitlements.active.azee_pro ? "Your A-Zee Pro access is active again." : "We didn’t find an active A-Zee Pro purchase on this store account.");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function manage() {
    setError("");
    try { await RevenueCatUI.presentCustomerCenter({ callbacks: { onRestoreCompleted: () => void done() } }); await done(); }
    catch (e) { setError((e as Error).message); }
  }

  if (!pro) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <RevenueCatUI.Paywall
          style={{ flex: 1 }}
          options={{ displayCloseButton: true }}
          onPurchaseCompleted={() => { void done(); router.back(); }}
          onRestoreCompleted={() => { void done(); }}
          onPurchaseError={({ error: e }) => setError(e.message)}
          onDismiss={() => router.back()}
        />
        {error ? <View style={{ padding: 12 }}><ErrorText>{error}</ErrorText></View> : null}
      </View>
    );
  }

  const lifetime = pro.expirationDate === null;
  return (
    <Screen narrow>
      <Title sub="Thank you for supporting A-Zee">A-Zee Pro</Title>
      <Card style={{ marginBottom: 10 }}>
        <Text style={{ color: t.accent, fontSize: 18, fontWeight: "700" }}>Active</Text>
        <Body style={{ marginTop: 4 }}>
          {lifetime ? "Lifetime access. It never expires."
            : pro.willRenew ? `Renews on ${date(pro.expirationDate)}.`
            : `Ends on ${date(pro.expirationDate)}. It won’t renew.`}
        </Body>
        {pro.periodType === "TRIAL" ? <Body muted style={{ marginTop: 4, fontSize: 13 }}>You’re in a free trial.</Body> : null}
        {pro.billingIssueDetectedAt ? <Body style={{ marginTop: 4, color: t.danger }}>There’s a problem with your payment. Update it in your store account to keep access.</Body> : null}
      </Card>
      <Button title="Manage subscription" onPress={manage} />
      <Button title="Restore purchases" variant="outline" onPress={onRestore} busy={busy} style={{ marginTop: 8 }} />
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
