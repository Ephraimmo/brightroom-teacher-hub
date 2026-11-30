import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/auth/auth-provider";
import { listMyLessons } from "@/lib/timetable";

/** Query key for the signed-in person's lessons; invalidate ["my-lessons"] after a change. */
export const lessonsKey = (userId: string | undefined, from: string, to: string) => [
  "my-lessons",
  userId ?? "signed-out",
  from,
  to,
];

/**
 * The signed-in person's lessons between two dates ("YYYY-MM-DD", at most 62
 * days): lessons they teach, their own class's, and their children's. For
 * dashboards, pass today twice (todayIn() from src/domain/timetable).
 */
export function useMyLessons(from: string, to: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: lessonsKey(user?.id, from, to),
    enabled: Boolean(user),
    retry: false,
    queryFn: () => listMyLessons(from, to),
  });
}
