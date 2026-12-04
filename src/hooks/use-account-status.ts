import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import { isAccountStatus, type AccountStatus } from "@/domain/account-status";
import { isDemo } from "@/demo/demo-session";
import { myAccountStatus } from "@/demo/demo-store";
import { rpcOrThrow } from "@/lib/rpc";

/**
 * The signed-in user's account status. No row means active.
 */
export function useAccountStatus() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["account-status", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: async (): Promise<AccountStatus> => {
      if (!user) throw new Error("Sign in first.");
      if (isDemo()) return myAccountStatus();
      const status = await rpcOrThrow("my_account_status");
      return isAccountStatus(status) ? status : "active";
    },
  });
}
