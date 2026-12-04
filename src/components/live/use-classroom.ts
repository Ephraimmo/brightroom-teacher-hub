import { useCallback, useEffect, useRef, useState } from "react";
import type { Room, RemoteTrack, LocalTrack, Participant } from "livekit-client";

import {
  canShareScreen,
  classifyMediaError,
  classifyScreenError,
  screenProblemText,
  classroomError,
  mediaProblemText,
  type ClassroomPerson,
  type ClassroomStatus,
  type DeviceKind,
} from "@/domain/classroom";
import { PERSONAL_MIC, ROOM_MIC } from "@/domain/hybrid";
import { BOARD_TOPIC } from "@/domain/live-board";
import { getLessonRoomAccess } from "@/lib/join-lesson";

type Track = RemoteTrack | LocalTrack;

export interface ClassroomTile extends ClassroomPerson {
  video: Track | null;
  audio: Track | null;
  /** Their shared screen, window or tab. */
  screen: Track | null;
  sharing: boolean;
}

export interface ClassroomDevices {
  microphones: MediaDeviceInfo[];
  cameras: MediaDeviceInfo[];
}

const SOURCE = { mic: "microphone", camera: "camera" } as const;

function tileOf(p: Participant, isLocal: boolean): ClassroomTile {
  const cam = p.getTrackPublication("camera" as never);
  const mic = p.getTrackPublication("microphone" as never);
  const screen = p.getTrackPublication("screen_share" as never);
  return {
    identity: p.identity,
    name: p.name || p.identity,
    isLocal,
    isSpeaking: p.isSpeaking,
    micOn: p.isMicrophoneEnabled,
    camOn: p.isCameraEnabled,
    quality: String(p.connectionQuality ?? "unknown"),
    video: (cam?.track as Track | undefined) ?? null,
    screen: (screen?.track as Track | undefined) ?? null,
    sharing: p.isScreenShareEnabled,
    // Your own microphone is never played back to you.
    audio: isLocal ? null : ((mic?.track as Track | undefined) ?? null),
  };
}

/**
 * Connects the browser to a lesson's LiveKit room (P6-04): asks the server for a
 * token (only issued to someone admitted), connects, and keeps the people and
 * the connection state up to date. In demo mode nothing real is created and a
 * simulated room is shown instead.
 */
export function useClassroom(lessonId: string) {
  const roomRef = useRef<Room | null>(null);
  const [status, setStatus] = useState<ClassroomStatus>("getting-access");
  const [error, setError] = useState<string | null>(null);
  const [simulated, setSimulated] = useState(false);
  const [tiles, setTiles] = useState<ClassroomTile[]>([]);
  const [devices, setDevices] = useState<ClassroomDevices>({ microphones: [], cameras: [] });
  const [problems, setProblems] = useState<Partial<Record<DeviceKind, string>>>({});
  const [canPublish, setCanPublish] = useState(false);
  const [screenProblem, setScreenProblem] = useState<string | null>(null);
  const [pings, setPings] = useState(0);
  const boardHandlers = useRef(new Set<(payload: Uint8Array) => void>());
  const [roomMode, setRoomModeState] = useState(false);
  const [roomVolume, setRoomVolume] = useState(0.8);
  const [autoDuck, setAutoDuck] = useState(true);
  const [attempt, setAttempt] = useState(0);

  const refresh = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    setTiles([
      tileOf(room.localParticipant, true),
      ...[...room.remoteParticipants.values()].map((p) => tileOf(p, false)),
    ]);
    setCanPublish(room.localParticipant.permissions?.canPublish ?? false);
  }, []);

  const loadDevices = useCallback(async () => {
    const { Room: LiveRoom } = await import("livekit-client");
    try {
      const [microphones, cameras] = await Promise.all([
        LiveRoom.getLocalDevices("audioinput", false),
        LiveRoom.getLocalDevices("videoinput", false),
      ]);
      setDevices({ microphones, cameras });
    } catch {
      setDevices({ microphones: [], cameras: [] });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus("getting-access");
    setError(null);
    (async () => {
      try {
        const access = await getLessonRoomAccess(lessonId);
        if (cancelled) return;
        if (access.simulated) {
          setSimulated(true);
          setStatus("connected");
          setCanPublish(true);
          setTiles([
            {
              identity: "me",
              name: "You",
              isLocal: true,
              isSpeaking: false,
              micOn: false,
              camOn: false,
              quality: "excellent",
              video: null,
              audio: null,
              screen: null,
              sharing: false,
            },
            {
              identity: "t",
              name: "Ms Dlamini (demo)",
              isLocal: false,
              isSpeaking: true,
              micOn: true,
              camOn: false,
              quality: "good",
              video: null,
              audio: null,
              screen: null,
              sharing: false,
            },
          ]);
          return;
        }
        setStatus("connecting");
        const { Room: LiveRoom, RoomEvent } = await import("livekit-client");
        const room = new LiveRoom({ adaptiveStream: true, dynacast: true });
        roomRef.current = room;
        const events = [
          RoomEvent.ParticipantConnected,
          RoomEvent.ParticipantDisconnected,
          RoomEvent.TrackSubscribed,
          RoomEvent.TrackUnsubscribed,
          RoomEvent.TrackMuted,
          RoomEvent.TrackUnmuted,
          RoomEvent.LocalTrackPublished,
          RoomEvent.LocalTrackUnpublished,
          RoomEvent.ActiveSpeakersChanged,
          RoomEvent.ConnectionQualityChanged,
          RoomEvent.ParticipantPermissionsChanged,
        ];
        // These events all mean "redraw the people"; LiveKit types each one differently.
        const listen = room as unknown as { on: (event: string, handler: () => void) => void };
        for (const e of events) listen.on(e, refresh);
        // A small message from anyone in the room: the hands or people changed, so re-read them.
        room.on(
          RoomEvent.DataReceived,
          (payload: Uint8Array, _from?: unknown, _kind?: unknown, topic?: string) => {
            if (topic === BOARD_TOPIC) {
              for (const handler of boardHandlers.current) handler(payload);
              return;
            }
            setPings((n) => n + 1);
          },
        );
        room.on(RoomEvent.Reconnecting, () => setStatus("reconnecting"));
        room.on(RoomEvent.Reconnected, () => {
          setStatus("connected");
          refresh();
        });
        room.on(RoomEvent.Disconnected, () => setStatus("disconnected"));
        room.on(RoomEvent.MediaDevicesChanged, () => void loadDevices());
        await room.connect(access.url, access.token);
        if (cancelled) {
          void room.disconnect();
          return;
        }
        setStatus("connected");
        refresh();
        void loadDevices();
      } catch (e) {
        if (cancelled) return;
        setError(classroomError(e));
        setStatus("failed");
      }
    })();
    return () => {
      cancelled = true;
      const room = roomRef.current;
      roomRef.current = null;
      if (room) void room.disconnect();
    };
  }, [lessonId, attempt, refresh, loadDevices]);

  /** Turns the microphone or camera on or off, explaining it when the browser or the teacher says no. */
  const toggle = useCallback(
    async (kind: DeviceKind) => {
      setProblems((p) => ({ ...p, [kind]: undefined }));
      const room = roomRef.current;
      if (simulated) {
        setTiles((t) =>
          t.map((x) =>
            x.isLocal
              ? {
                  ...x,
                  [kind === "microphone" ? "micOn" : "camOn"]: !(kind === "microphone"
                    ? x.micOn
                    : x.camOn),
                }
              : x,
          ),
        );
        return;
      }
      if (!room) return;
      const lp = room.localParticipant;
      const on = kind === "microphone" ? lp.isMicrophoneEnabled : lp.isCameraEnabled;
      try {
        if (!on && lp.permissions?.canPublish === false)
          throw Object.assign(new Error("not allowed"), { name: "NotAllowed" });
        if (kind === "microphone") await lp.setMicrophoneEnabled(!on);
        else await lp.setCameraEnabled(!on);
        void loadDevices();
      } catch (e) {
        const problem = classifyMediaError(e, lp.permissions?.canPublish !== false);
        setProblems((p) => ({ ...p, [kind]: mediaProblemText(problem, kind) }));
      }
      refresh();
    },
    [simulated, refresh, loadDevices],
  );

  /** Starts or stops sharing your screen, window or tab, explaining it when that isn't possible. */
  const toggleScreen = useCallback(async () => {
    setScreenProblem(null);
    if (simulated) {
      setTiles((t) => t.map((x) => (x.isLocal ? { ...x, sharing: !x.sharing } : x)));
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    const lp = room.localParticipant;
    const supported = canShareScreen(
      typeof navigator === "undefined" ? undefined : navigator.mediaDevices,
    );
    try {
      if (!lp.isScreenShareEnabled && (!supported || lp.permissions?.canPublish === false)) {
        throw Object.assign(new Error("cannot share"), { name: "NotAllowed" });
      }
      await lp.setScreenShareEnabled(!lp.isScreenShareEnabled);
    } catch (e) {
      setScreenProblem(
        screenProblemText(classifyScreenError(e, lp.permissions?.canPublish !== false, supported)),
      );
    }
    refresh();
  }, [simulated, refresh]);

  /** Tells everyone in the room that hands or people changed, so their screens refresh at once. */
  const notifyHands = useCallback(() => {
    setPings((n) => n + 1);
    const room = roomRef.current;
    if (!room) return;
    void room.localParticipant
      .publishData(new TextEncoder().encode("hands"), { reliable: true })
      .catch(() => undefined);
  }, []);

  /**
   * Room mode (hybrid lessons): this device is the classroom's connection. The
   * microphone restarts with settings that pick up the whole room.
   */
  const setRoomMode = useCallback(
    async (on: boolean) => {
      setRoomModeState(on);
      const room = roomRef.current;
      if (!room || simulated) return;
      const lp = room.localParticipant;
      if (!lp.isMicrophoneEnabled) return;
      try {
        await lp.setMicrophoneEnabled(false);
        await lp.setMicrophoneEnabled(true, on ? { ...ROOM_MIC } : { ...PERSONAL_MIC });
      } catch (e) {
        setProblems((p) => ({
          ...p,
          microphone: mediaProblemText(
            classifyMediaError(e, lp.permissions?.canPublish !== false),
            "microphone",
          ),
        }));
      }
      refresh();
    },
    [simulated, refresh],
  );

  /** Sends a whiteboard message to everyone in the room (P5-10). */
  const sendBoard = useCallback((payload: Uint8Array<ArrayBuffer>) => {
    const room = roomRef.current;
    if (!room) return;
    void room.localParticipant
      .publishData(payload, { reliable: true, topic: BOARD_TOPIC })
      .catch(() => undefined);
  }, []);

  /** Listens for whiteboard messages; returns a function that stops listening. */
  const subscribeBoard = useCallback((handler: (payload: Uint8Array) => void) => {
    boardHandlers.current.add(handler);
    return () => {
      boardHandlers.current.delete(handler);
    };
  }, []);

  /** Uses a different microphone or camera. */
  const chooseDevice = useCallback(async (kind: DeviceKind, deviceId: string) => {
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.switchActiveDevice(kind === "microphone" ? "audioinput" : "videoinput", deviceId);
    } catch (e) {
      setProblems((p) => ({ ...p, [kind]: mediaProblemText(classifyMediaError(e, true), kind) }));
    }
  }, []);

  const leave = useCallback(async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) await room.disconnect();
    setStatus("disconnected");
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return {
    status,
    error,
    simulated,
    tiles,
    devices,
    problems,
    screenProblem,
    pings,
    notifyHands,
    sendBoard,
    subscribeBoard,
    roomMode,
    setRoomMode,
    roomVolume,
    setRoomVolume,
    autoDuck,
    setAutoDuck,
    canPublish,
    toggle,
    toggleScreen,
    chooseDevice,
    leave,
    retry,
    SOURCE,
  };
}
