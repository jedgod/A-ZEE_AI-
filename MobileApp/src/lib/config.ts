// The A-Zee server the app talks to. Set EXPO_PUBLIC_API_URL when you build or start the app:
//   development on your PC:   EXPO_PUBLIC_API_URL=http://<your PC's LAN address>:3000   (npm run dev:lan)
//   a store build:             EXPO_PUBLIC_API_URL=https://your-domain.example      (HTTPS is required)
// Store builds must use HTTPS: iOS blocks plain http by default, and Android does too.

const raw = process.env.EXPO_PUBLIC_API_URL ?? "";

export const API_URL = raw.replace(/\/+$/, "");
export const API_CONFIGURED = /^https?:\/\/[^/\s]+/.test(API_URL);

export const MAX_MESSAGE_CHARACTERS = 20_000; // the server's limit for one message
export const MAX_CONTEXT_MESSAGES = 24;       // the server's limit for one request

// RevenueCat (in-app purchases). Use the Test Store key (test_...) for development builds only; store builds need the
// platform key from RevenueCat (appl_... for iOS, goog_... for Android). Leave it empty to hide the subscription screen.
export const REVENUECAT_API_KEY = process.env.EXPO_PUBLIC_REVENUECAT_API_KEY ?? "";
/** The RevenueCat entitlement that unlocks the paid plan (the server maps it to a plan in /api/webhooks/revenuecat). */
export const PRO_ENTITLEMENT = "azee_pro";
