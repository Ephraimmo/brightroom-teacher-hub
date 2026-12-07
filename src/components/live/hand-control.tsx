import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Hand } from "lucide-react";

import { Button } from "@/components/ui/button";
import { handText, joinError } from "@/domain/join-lesson";
import { getMyHand, lowerHand, raiseHand } from "@/lib/join-lesson";

/**
 * A learner's raise-hand button (P6-07): put your hand up, see your place in the
 * speaking queue, take it down. Updates the moment anyone in the room says hands
 * changed, and every few seconds regardless.
 */
export function HandControl({
  lessonId,
  refreshKey,
  onChanged,
}: {
  lessonId: string;
  refreshKey: number;
  onChanged: () => void;
}) {
  const queryClient = useQueryClient();
  const hand = useQuery({
    queryKey: ["my-hand", lessonId, refreshKey],
    retry: false,
    refetchInterval: 5_000,
    queryFn: () => getMyHand(lessonId),
  });
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ["my-hand", lessonId] });
    onChanged();
  };
  const raise = useMutation({ mutationFn: () => raiseHand(lessonId), onSuccess: done });
  const lower = useMutation({ mutationFn: () => lowerHand(lessonId), onSuccess: done });
  const state = hand.data;
  const text = state ? handText(state) : "";
  const failure = raise.error ?? lower.error;

  // A hand that disappeared without the learner lowering it was declined or answered.
  if (!state) return null;
  return (
    <div className="hand-control" role="group" aria-label="Raise your hand">
      {state.canSpeak ? (
        <p role="status">{text}</p>
      ) : (
        <>
          <Button
            type="button"
            variant={state.raised ? "default" : "outline"}
            aria-pressed={state.raised}
            disabled={raise.isPending || lower.isPending}
            onClick={() => (state.raised ? lower.mutate() : raise.mutate())}
          >
            <Hand aria-hidden="true" /> {state.raised ? "Lower hand" : "Raise hand"}
          </Button>
          {text ? <p role="status">{text}</p> : null}
        </>
      )}
      {failure ? (
        <p className="form-error" role="alert">
          {joinError(failure)}
        </p>
      ) : null}
    </div>
  );
}
