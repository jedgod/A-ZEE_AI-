import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider } from "@/lib/auth";
import { PurchasesProvider } from "@/lib/purchases";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <PurchasesProvider>
          <StatusBar style="auto" />
          <Stack screenOptions={{ headerShown: false }} />
        </PurchasesProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
