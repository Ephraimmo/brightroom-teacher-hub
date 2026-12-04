import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import { isDemo } from "@/demo/demo-session";
import { myMfa } from "@/demo/demo-store";
import { loadMfa, type MfaInfo } from "@/lib/auth-client";

export type { MfaFactor, MfaInfo } from "@/lib/auth-client";

export const mfaKey = (userId: string | undefined) => ["mfa", userId ?? "signed-out"] as const;

/** This session's MFA level and the person's verified authenticator apps. */
export function useMfa() {
  const { user } = useAuth();
  return useQuery({
    queryKey: mfaKey(user?.id),
    enabled: Boolean(user),
    queryFn: async (): Promise<MfaInfo> => {
      if (isDemo()) return myMfa();
      return loadMfa();
    },
  });
}
