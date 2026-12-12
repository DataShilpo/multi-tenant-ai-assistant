"use client";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setOnUnauthorized, tokenStore } from "./api";

interface User {
  id: string;
  email: string;
  name: string;
}
interface AuthState {
  user: User | null;
  ready: boolean;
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

  const signOut = useCallback(() => {
    tokenStore.clear();
    setUser(null);
    router.replace("/login");
  }, [router]);

  useEffect(() => {
    setOnUnauthorized(signOut);
  }, [signOut]);

  useEffect(() => {
    if (!tokenStore.get()) {
      setReady(true);
      return;
    }
    api<{ user: User }>("/me")
      .then((r) => setUser(r.user))
      .catch(() => tokenStore.clear())
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (ready && !user && pathname !== "/login") router.replace("/login");
  }, [ready, user, pathname, router]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      ready,
      signOut,
      signIn: (token, u) => {
        tokenStore.set(token);
        setUser(u);
      },
    }),
    [user, ready, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
