import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Purchases, { LOG_LEVEL, type CustomerInfo, type PurchasesEntitlementInfo } from "react-native-purchases";
import { useAuth } from "./auth";
import { PRO_ENTITLEMENT, REVENUECAT_API_KEY } from "./config";

type PurchasesState = {
  /** False when no RevenueCat key is set or the SDK could not start; the app then hides the subscription screen. */
  available: boolean;
  loading: boolean;
  customerInfo: CustomerInfo | null;
  /** The active azee_pro entitlement, or null. */
  pro: PurchasesEntitlementInfo | null;
  refresh(): Promise<void>;
  restore(): Promise<CustomerInfo>;
};

const Ctx = createContext<PurchasesState | null>(null);

/**
 * Starts RevenueCat once and keeps it signed in as the AZ account (app user id = account id), so the server's
 * RevenueCat webhook knows whose plan to change. Customer info updates arrive through a listener.
 */
export function PurchasesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [available, setAvailable] = useState(false);
  const [loading, setLoading] = useState(Boolean(REVENUECAT_API_KEY));
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!REVENUECAT_API_KEY) return;
    let cancelled = false;
    (async () => {
      try {
        if (!user) {
          if (started.current) await Purchases.logOut().catch(() => undefined); // anonymous users cannot log out
          if (!cancelled) { setCustomerInfo(null); setLoading(false); }
          return;
        }
        if (!started.current) {
          if (__DEV__) await Purchases.setLogLevel(LOG_LEVEL.DEBUG);
          Purchases.configure({ apiKey: REVENUECAT_API_KEY, appUserID: user.id });
          started.current = true;
          Purchases.addCustomerInfoUpdateListener(info => setCustomerInfo(info));
        }
        const result = await Purchases.logIn(user.id); // no-op when already this user
        if (!cancelled) { setCustomerInfo(result.customerInfo); setAvailable(true); }
      } catch (error) {
        console.warn("RevenueCat unavailable:", (error as Error).message);
        if (!cancelled) setAvailable(false);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  const refresh = useCallback(async () => {
    if (!started.current) return;
    setCustomerInfo(await Purchases.getCustomerInfo());
  }, []);
  const restore = useCallback(async () => {
    const info = await Purchases.restorePurchases();
    setCustomerInfo(info);
    return info;
  }, []);

  const value = useMemo<PurchasesState>(() => ({
    available, loading, customerInfo, refresh, restore,
    pro: customerInfo?.entitlements.active[PRO_ENTITLEMENT] ?? null,
  }), [available, loading, customerInfo, refresh, restore]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePurchases(): PurchasesState {
  const value = useContext(Ctx);
  if (!value) throw new Error("usePurchases must be used inside PurchasesProvider");
  return value;
}
