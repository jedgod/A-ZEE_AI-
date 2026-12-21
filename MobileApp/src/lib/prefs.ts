import { useSyncExternalStore } from "react";
import * as SecureStore from "expo-secure-store";

// App-wide input preferences, the same on iOS and Android. They are saved on the device and apply at once.
// (Secure storage is the only key-value store this app ships; these values are not secret, they are just small.)

export type KeyboardAppearance = "system" | "light" | "dark";
export type Prefs = {
  dictation: boolean;                // show the Dictate (mic) button in chat
  autoCorrect: boolean;              // the keyboard corrects spelling as you type in chat
  autoCapitalize: boolean;           // start sentences with a capital letter
  returnSends: boolean;              // the keyboard's Return key sends the message instead of adding a new line
  keyboardAppearance: KeyboardAppearance; // iOS only: the keyboard's own light/dark look (Android has no such setting)
  autoSendDictation: boolean;        // "Autopilot": send the message by itself when you stop dictating
};

export const DEFAULT_PREFS: Prefs = {
  dictation: true, autoCorrect: true, autoCapitalize: true, returnSends: false, keyboardAppearance: "system", autoSendDictation: false,
};

const KEY = "azee.prefs";
const OPTIONS = ["system", "light", "dark"];

let current: Prefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());

/** Keeps only values of the right type, so a damaged or old saved copy can never break the app. */
export function cleanPrefs(raw: unknown): Prefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flag = (k: keyof Prefs) => (typeof r[k] === "boolean" ? (r[k] as boolean) : (DEFAULT_PREFS[k] as boolean));
  return {
    dictation: flag("dictation"), autoCorrect: flag("autoCorrect"), autoCapitalize: flag("autoCapitalize"),
    returnSends: flag("returnSends"), autoSendDictation: flag("autoSendDictation"),
    keyboardAppearance: typeof r.keyboardAppearance === "string" && OPTIONS.includes(r.keyboardAppearance) ? (r.keyboardAppearance as KeyboardAppearance) : "system",
  };
}

SecureStore.getItemAsync(KEY).then(saved => {
  if (!saved) return;
  try { current = cleanPrefs(JSON.parse(saved)); emit(); } catch { /* keep the defaults */ }
}).catch(() => undefined);

export function setPrefs(change: Partial<Prefs>): void {
  current = cleanPrefs({ ...current, ...change });
  emit();
  void SecureStore.setItemAsync(KEY, JSON.stringify(current)).catch(() => undefined);
}

export const getPrefs = () => current;
export function usePrefs(): Prefs {
  return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => current, () => DEFAULT_PREFS);
}
