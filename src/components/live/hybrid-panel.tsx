import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { hybridError } from "@/domain/hybrid";
import { getLessonAttendance } from "@/lib/live-attendance";
import { getInRoomLearners, setInRoomLearners } from "@/lib/hybrid";

import type { useClassroom } from "./use-classroom";

/**
 * The teacher's controls for a hybrid lesson (P6-11): this device carries the
 * room to remote learners and remote learners into the room, and the teacher
 * says which learners are physically there so attendance counts them.
 */
export function HybridPanel({
  lessonId,
  room,
}: {
  lessonId: string;
  room: ReturnType<typeof useClassroom>;
}) {
  const queryClient = useQueryClient();
  const learners = useQuery({
    queryKey: ["live-attendance", lessonId],
    retry: false,
    queryFn: () => getLessonAttendance(lessonId),
  });
  const marked = useQuery({
    queryKey: ["in-room", lessonId],
    retry: false,
    queryFn: () => getInRoomLearners(lessonId),
  });
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (marked.data) setChosen(new Set(marked.data));
  }, [marked.data]);
  const save = useMutation({
    mutationFn: () => setInRoomLearners(lessonId, [...chosen]),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["in-room", lessonId] });
      void queryClient.invalidateQueries({ queryKey: ["live-attendance", lessonId] });
    },
  });
  const toggle = (id: string, on: boolean) =>
    setChosen((c) => {
      const next = new Set(c);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <section className="chat-panel" role="region" aria-label="Hybrid lesson">
      <strong>Learners in the room and online</strong>
      <p className="form-hint">
        Turn on room mode when this computer carries the whole class: its microphone picks up the
        room so remote learners hear questions from learners sitting with you, and remote voices
        play through the room's speakers.
      </p>
      <label className="timetable-check">
        <input
          type="checkbox"
          checked={room.roomMode}
          onChange={(e) => void room.setRoomMode(e.target.checked)}
        />
        Room mode (microphone tuned for the whole room)
      </label>
      {room.roomMode ? (
        <>
          <label className="timetable-check">
            <input
              type="checkbox"
              checked={room.autoDuck}
              onChange={(e) => room.setAutoDuck(e.target.checked)}
            />
            Turn remote voices down while the room is speaking (stops feedback)
          </label>
          <label className="hybrid-volume">
            Remote voices through the room speakers
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(room.roomVolume * 100)}
              onChange={(e) => room.setRoomVolume(Number(e.target.value) / 100)}
              aria-valuetext={`${Math.round(room.roomVolume * 100)} percent`}
            />
          </label>
          <p className="form-hint">
            Keep the room speakers away from the microphone and the volume as low as learners still
            hear clearly. Run the Room setup test first if you haven't.
          </p>
        </>
      ) : null}
      <fieldset className="contact-choices">
        <legend>Who is in the room with you?</legend>
        {(learners.data ?? []).map((l) => (
          <label key={l.learnerId}>
            <input
              type="checkbox"
              checked={chosen.has(l.learnerId)}
              onChange={(e) => toggle(l.learnerId, e.target.checked)}
            />
            {l.name}
          </label>
        ))}
        {learners.isSuccess && (learners.data ?? []).length === 0 ? (
          <p className="form-hint">No learners in this class.</p>
        ) : null}
      </fieldset>
      {save.error ? (
        <p className="form-error" role="alert">
          {hybridError(save.error)}
        </p>
      ) : null}
      <div className="timetable-slot-actions">
        <Button type="button" size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          Save who is in the room
        </Button>
        {save.isSuccess ? <span role="status">Saved. They count as present.</span> : null}
      </div>
    </section>
  );
}
