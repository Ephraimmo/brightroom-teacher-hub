import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import type { PlatformRole } from "@/domain/permissions";
import { isDemo } from "@/demo/demo-session";
import { myRoles as demoRoles } from "@/demo/demo-store";
import { rpc } from "@/lib/rpc";

const KNOWN: readonly PlatformRole[] = [
  "platform_admin",
  "school_admin",
  "teacher",
  "learner",
  "parent",
];

/**
 * The signed-in user's roles: global roles (user_roles) plus school roles
 * from active memberships (P3-01's my_roles()). Before that database update is
 * applied, falls back to reading user_roles, where RLS returns only the
 * user's own rows. Shared cache key with the account page.
 */
export function useUserRoles() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["user-roles", user?.id ?? "signed-out"],
    enabled: Boolean(user),
    queryFn: async (): Promise<{ role: PlatformRole }[]> => {
      if (!user) throw new Error("Sign in to view account access.");
      if (isDemo()) {
        const values = await demoRoles();
        return KNOWN.filter((r) => values.includes(r)).map((role) => ({ role }));
      }
      const { data, error } = await rpc<unknown[]>("my_roles");
      if (error) throw error;
      const values = (data ?? []).map(String);
      return KNOWN.filter((r) => values.includes(r)).map((role) => ({ role }));
    },
  });
}
