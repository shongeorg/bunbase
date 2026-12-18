import { useCallback, useEffect, useMemo, useState } from "react";
import { sdk } from "../../services/sdk";
import { AuthContext } from "./auth.context";

const WORKSPACE_STORAGE_KEY = "bunbase.workspaceId";

/**
 * Owns the platform session. The access JWT is kept only in SDK memory; on a
 * page reload the session is restored from the HttpOnly `bb_refresh` cookie.
 */
export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => sdk.getSession());
  const [status, setStatus] = useState(() => (sdk.isAuthenticated() ? "authenticated" : "loading"));

  useEffect(() => {
    let cancelled = false;
    const unsubscribe = sdk.onAuthChange((next) => {
      if (cancelled) return;
      setSession(next);
      setStatus(next ? "authenticated" : "anonymous");
    });

    if (sdk.isAuthenticated()) {
      setSession(sdk.getSession());
      setStatus("authenticated");
    } else {
      (async () => {
        try {
          const restored = await sdk.auth.restoreSession();
          if (cancelled) return;
          if (restored) {
            setSession(restored);
            setStatus("authenticated");
          } else {
            setSession(null);
            setStatus("anonymous");
          }
        } catch {
          if (cancelled) return;
          setSession(null);
          setStatus("anonymous");
        }
      })();
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const signUp = useCallback(async (input) => {
    const next = await sdk.auth.signUp(input);
    setSession(next);
    setStatus("authenticated");
    return next;
  }, []);

  const signIn = useCallback(async (input) => {
    const next = await sdk.auth.signIn(input);
    setSession(next);
    setStatus("authenticated");
    return next;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await sdk.auth.signOut();
    } finally {
      try {
        window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
      } catch {
        // localStorage can be unavailable in private/sandboxed contexts.
      }
      setSession(null);
      setStatus("anonymous");
    }
  }, []);

  const value = useMemo(
    () => ({
      session,
      account: session?.account ?? null,
      status,
      loading: status === "loading",
      isAuthenticated: status === "authenticated",
      signUp,
      signIn,
      signOut,
    }),
    [session, status, signUp, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
