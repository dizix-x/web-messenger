import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser } from "@messenger/shared";
import { api, getToken, setToken } from "./lib/api";
import { isE2eeUnlocked, lockE2ee, unlockIdentity, hasStoredIdentity } from "./lib/e2ee";

type AuthState = {
  user: AuthUser | null;
  needsSetup: boolean;
  needsPasswordChange: boolean;
  loading: boolean;
  e2eeReady: boolean;
  setE2eeReady: (v: boolean) => void;
  login: (login: string, password: string) => Promise<{
    needsSetup: boolean;
    needsPasswordChange: boolean;
  }>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (user: AuthUser) => void;
  clearPasswordChange: () => void;
};

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [needsPasswordChange, setNeedsPasswordChange] = useState(false);
  const [loading, setLoading] = useState(true);
  const [e2eeReady, setE2eeReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUserState(null);
      setE2eeReady(false);
      setLoading(false);
      return;
    }
    try {
      const data = await api<{
        user: AuthUser;
        needsSetup: boolean;
        needsPasswordChange?: boolean;
      }>("/api/auth/me");
      setUserState(data.user);
      setNeedsSetup(data.needsSetup);
      setNeedsPasswordChange(Boolean(data.needsPasswordChange));
      setE2eeReady(isE2eeUnlocked(data.user.id));
    } catch {
      setToken(null);
      setUserState(null);
      setE2eeReady(false);
      lockE2ee();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (loginName: string, password: string) => {
    const data = await api<{
      token: string;
      user: AuthUser;
      needsSetup: boolean;
      needsPasswordChange?: boolean;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ login: loginName, password }),
    });
    setToken(data.token);
    setUserState(data.user);
    setNeedsSetup(data.needsSetup);
    setNeedsPasswordChange(Boolean(data.needsPasswordChange));

    if (!data.needsSetup && !data.needsPasswordChange) {
      const has = await hasStoredIdentity(data.user.id);
      if (has) {
        const ok = await unlockIdentity(data.user.id, password);
        setE2eeReady(ok);
      } else {
        setE2eeReady(false);
      }
    } else {
      setE2eeReady(false);
    }

    return {
      needsSetup: data.needsSetup,
      needsPasswordChange: Boolean(data.needsPasswordChange),
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    lockE2ee();
    setToken(null);
    setUserState(null);
    setNeedsSetup(false);
    setNeedsPasswordChange(false);
    setE2eeReady(false);
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      needsSetup,
      needsPasswordChange,
      loading,
      e2eeReady,
      setE2eeReady,
      login,
      logout,
      refresh,
      setUser: (u) => {
        setUserState(u);
        setNeedsSetup(false);
        setNeedsPasswordChange(Boolean(u.mustChangePassword));
        setE2eeReady(isE2eeUnlocked(u.id));
      },
      clearPasswordChange: () => setNeedsPasswordChange(false),
    }),
    [user, needsSetup, needsPasswordChange, loading, e2eeReady, login, logout, refresh],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error("AuthProvider missing");
  return ctx;
}
