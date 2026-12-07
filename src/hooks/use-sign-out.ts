import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { getUser, signOut as signOutBackend } from "@/lib/auth-client";
import { clearUser } from "@/lib/offline-store";

/** Signs out, clears cached data from the previous user, and returns to sign-in. */
export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");

  async function signOut() {
    setError("");
    await queryClient.cancelQueries();
    queryClient.clear();
    // P10-07: saved files and queued ticks belong to this person only.
    const signedIn = await getUser().catch(() => null);
    const userId = signedIn?.id ?? null;
    if (userId) await clearUser(userId).catch(() => undefined);
    if (!(await signOutBackend())) {
      setError("You could not be signed out. Please try again.");
      return;
    }
    await navigate({ to: "/auth", replace: true });
  }

  return { signOut, error };
}
