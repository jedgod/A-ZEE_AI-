import { useEffect } from "react";
import { Pressable, Text } from "react-native";
import { Redirect, Stack, useRouter } from "expo-router";
import { Loading } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { registerForPush } from "@/lib/push";

/** Back button that still works when a screen was opened directly (a link or notification) and has nothing behind it. */
function BackButton() {
  const router = useRouter();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
      <Text style={{ fontSize: 30, lineHeight: 32 }}>{"\u2039"}</Text>
    </Pressable>
  );
}

/** Everything signed-in. Guests go to sign-in; unverified accounts go to verification. */
export default function AppLayout() {
  const { loading, user, verified } = useAuth();
  // Once signed in and verified, ask to receive alerts on the lock screen (does nothing in a build without the push module).
  useEffect(() => { if (user && verified) void registerForPush(); }, [user?.id, verified]);
  if (loading) return <Loading />;
  if (!user) return <Redirect href="/sign-in" />;
  if (!verified) return <Redirect href="/verify" />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="keyboard" options={{ headerShown: true, headerLeft: () => <BackButton />, title: "AZLinqext keyboard" }} />
      <Stack.Screen name="review" options={{ headerShown: true, headerLeft: () => <BackButton />, title: "Review draft" }} />
      <Stack.Screen name="autopilot" options={{ headerShown: true, headerLeft: () => <BackButton />, title: "Autopilot" }} />
      <Stack.Screen name="subscription" options={{ headerShown: true, headerLeft: () => <BackButton />, title: "Subscription" }} />
      <Stack.Screen name="delete-account" options={{ headerShown: true, title: "Delete account", presentation: "modal" }} />
    </Stack>
  );
}
