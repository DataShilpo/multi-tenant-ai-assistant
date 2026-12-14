"use client";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, api, setOnUnauthorized, tokenStore } from "./api";

interface User {
  id: string;
  email: string;
  name: string;
}
interface AuthState {
  user: User | null;
  ready: boolean;
  /** Set when the API could not be reached or did not answer; the stored session is kept so a retry can work. */
  serverProblem: string | null;
  retry: () => void;
  signIn: (token: string, user: User) => void;
  signOut: () => void;
}

const Ctx = createContext<AuthState | null>(null);
export const useAuth = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [serverProblem, setServerProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const signOut = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    router.replace("/login");
  }, [router]);

  useEffect(() => {
    setOnUnauthorized(signOut);
  }, [signOut]);

  useEffect(() => {
    setServerProblem(null);
    if (!tokenStore.get()) {
      setReady(true);
      return;
    }
    api<{ user: User }>("/me", { timeoutMs: 8000 })
      .then((r) => setUser(r.user))
      .catch((e) => {
        // no answer is not the same as "not signed in": keep the session and let the person retry
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) setServerProblem(e.status === 0 ? e.message : `The server returned an error (${e.status}). Check the API terminal for details.`);
        else tokenStore.clear();
      })
      .finally(() => setReady(true));
  }, [attempt]);

  useEffect(() => {
    if (ready && !user && !serverProblem && pathname !== "/login") router.replace("/login");
  }, [ready, user, serverProblem, pathname, router]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      ready,
      serverProblem,
      retry: () => {
        setReady(false);
        setAttempt((n) => n + 1);
      },
      signOut,
      signIn: (token, u) => {
        tokenStore.set(token);
        setUser(u);
      },
    }),
    [user, ready, serverProblem, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
