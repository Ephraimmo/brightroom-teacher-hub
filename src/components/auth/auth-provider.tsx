import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { endDemo, isDemo, subscribeDemo } from "@/demo/demo-session";
import { clearDemoData, demoUser } from "@/demo/demo-store";
import { getUser, onAuthChange, type AuthUser } from "@/lib/auth-client";

export type { AuthUser };

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** In demo mode the demo person is "signed in"; otherwise the real session's user. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const realUser = useRef<AuthUser | null>(null);
  const queryClient = useQueryClient();
  const router = useRouter();

  useEffect(() => {
    let mounted = true;
    const current = () => (isDemo() ? demoUser() : null) ?? realUser.current;

    // Demo mode doesn't wait for the auth backend.
    if (isDemo()) {
      setUser(current());
      setIsLoading(false);
    }

    void getUser()
      .catch(() => null)
      .then((found) => {
        if (!mounted) return;
        realUser.current = found;
        setUser(current());
        setIsLoading(false);
      });

    const unsubscribeAuth = onAuthChange((event, changedUser) => {
      realUser.current = changedUser;
      // A real sign-in ends demo mode.
      if (event === "SIGNED_IN" && changedUser && isDemo()) {
        endDemo();
        clearDemoData();
      }
      setUser(current());
      setIsLoading(false);
      void router.invalidate();
      if (event !== "SIGNED_OUT") void queryClient.invalidateQueries();
    });

    const unsubscribeDemo = subscribeDemo(() => {
      setUser(current());
      void router.invalidate();
      void queryClient.invalidateQueries();
    });

    return () => {
      mounted = false;
      unsubscribeAuth();
      unsubscribeDemo();
    };
  }, [queryClient, router]);

  return <AuthContext.Provider value={{ user, isLoading }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider");
  return value;
}
