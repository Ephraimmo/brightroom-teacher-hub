import { Link } from "@tanstack/react-router";
import { Mic, MicOff, MonitorUp, PhoneOff, RefreshCw, Video, VideoOff } from "lucide-react";
import { useEffect, useRef } from "react";

import { AppShell } from "@/components/app-shell/app-shell";
import { StatusPill } from "@/components/design/status-pill";
import { TeacherWorkspace } from "@/components/teacher/teacher-workspace";
import { Button } from "@/components/ui/button";
import { remoteVolume } from "@/domain/hybrid";
import { activeSharer, deviceLabel, orderPeople, statusText } from "@/domain/classroom";
import { leaveLesson } from "@/lib/join-lesson";

import { BoardPanel } from "./board-panel";
import { ChatPanel } from "./chat-panel";
import { RecordingBanner, RecordingsList } from "./recording-panel";
import { HybridPanel } from "./hybrid-panel";
import { HandControl } from "./hand-control";
import { WaitingRoom } from "./join-panel";
import { useClassroom, type ClassroomTile } from "./use-classroom";

type Audience = "teacher" | "learner";

/** The live classroom (P6-04): your camera and microphone, everyone's video, connection state. */
export function ClassroomPage({ lessonId, audience }: { lessonId: string; audience: Audience }) {
  const body = <Classroom lessonId={lessonId} audience={audience} />;
  const description =
    "Live lesson. Turn your microphone and camera on or off, choose devices, and see how you're connected.";
  if (audience === "teacher") {
    return (
      <TeacherWorkspace title="Classroom" description={description} sample={false}>
        {body}
      </TeacherWorkspace>
    );
  }
  return (
    <AppShell role="learner" eyebrow="MY LEARNING" title="Classroom" description={description}>
      {body}
    </AppShell>
  );
}

function Classroom({ lessonId, audience }: { lessonId: string; audience: Audience }) {
  const room = useClassroom(lessonId);
  const status = statusText(room.status);
  const back = audience === "teacher" ? "/teach/live" : "/learn/live";
  const me = room.tiles.find((t) => t.isLocal);
  // In a hybrid room, remote voices drop while the room is speaking so the microphone doesn't hear the speakers.
  const volume = room.roomMode
    ? remoteVolume({
        roomVolume: room.roomVolume,
        roomSpeaking: Boolean(me?.isSpeaking),
        autoDuck: room.autoDuck,
      })
    : 1;

  return (
    <section className="workspace-panel classroom" aria-label="Classroom">
      <div className="classroom-bar">
        <StatusPill tone={status.tone}>
          <span role="status">{status.text}</span>
        </StatusPill>
        {room.simulated ? (
          <span className="form-hint">
            Demo mode: this is a simulated room, nothing real is sent.
          </span>
        ) : null}
        {audience === "teacher" ? (
          <Link to="/teach/room-setup" className="classroom-back">
            Check your devices
          </Link>
        ) : null}
        <Link to={back} className="classroom-back">
          Back to Live lessons
        </Link>
      </div>

      {room.error ? (
        <p className="form-message form-message--error" role="alert">
          {room.error}
        </p>
      ) : null}
      {room.status === "reconnecting" ? (
        <p className="form-message" role="status">
          Your connection dropped. Stay on this page: you'll be put back in the room as soon as the
          network returns.
        </p>
      ) : null}
      {room.status === "failed" || room.status === "disconnected" ? (
        <div className="timetable-slot-actions">
          <Button type="button" size="sm" onClick={room.retry}>
            <RefreshCw aria-hidden="true" /> {room.status === "failed" ? "Try again" : "Join again"}
          </Button>
        </div>
      ) : null}

      {room.status === "connected" || room.status === "reconnecting" ? (
        <>
          <RecordingBanner lessonId={lessonId} host={audience === "teacher"} />
          <BoardPanel lessonId={lessonId} host={audience === "teacher"} room={room} />
          <SharedScreen
            tile={activeSharer(room.tiles) ?? room.tiles.find((t) => t.sharing) ?? null}
          />
          <div className="classroom-grid" aria-label="People in the room">
            {orderPeople(room.tiles).map((t) => (
              <Tile key={t.identity} tile={t} volume={volume} />
            ))}
          </div>

          <div className="classroom-controls" role="group" aria-label="Your controls">
            <Button
              type="button"
              variant={me?.micOn ? "default" : "outline"}
              aria-pressed={me?.micOn ?? false}
              onClick={() => void room.toggle("microphone")}
            >
              {me?.micOn ? <Mic aria-hidden="true" /> : <MicOff aria-hidden="true" />}
              {me?.micOn ? "Mute microphone" : "Turn on microphone"}
            </Button>
            <Button
              type="button"
              variant={me?.camOn ? "default" : "outline"}
              aria-pressed={me?.camOn ?? false}
              onClick={() => void room.toggle("camera")}
            >
              {me?.camOn ? <Video aria-hidden="true" /> : <VideoOff aria-hidden="true" />}
              {me?.camOn ? "Turn off camera" : "Turn on camera"}
            </Button>
            {room.canPublish || room.simulated ? (
              <Button
                type="button"
                variant={me?.sharing ? "default" : "outline"}
                aria-pressed={me?.sharing ?? false}
                onClick={() => void room.toggleScreen()}
              >
                <MonitorUp aria-hidden="true" />
                {me?.sharing ? "Stop sharing" : "Share screen"}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                void room.leave();
                void leaveLesson(lessonId).catch(() => undefined);
              }}
            >
              <PhoneOff aria-hidden="true" /> Leave
            </Button>
          </div>

          {!room.canPublish && audience === "learner" ? (
            <p className="form-hint">
              You're listening. Your teacher decides when you can speak or share your camera.
            </p>
          ) : null}
          {room.problems.microphone ? (
            <p className="form-error" role="alert">
              {room.problems.microphone}
            </p>
          ) : null}
          {room.screenProblem ? (
            <p className="form-error" role="alert">
              {room.screenProblem}
            </p>
          ) : null}
          {room.problems.camera ? (
            <p className="form-error" role="alert">
              {room.problems.camera}
            </p>
          ) : null}

          {audience === "teacher" ? <HybridPanel lessonId={lessonId} room={room} /> : null}
          {audience === "teacher" ? (
            <WaitingRoom lessonId={lessonId} refreshKey={room.pings} onChanged={room.notifyHands} />
          ) : (
            <HandControl lessonId={lessonId} refreshKey={room.pings} onChanged={room.notifyHands} />
          )}
          <RecordingsList lessonId={lessonId} />
          <ChatPanel
            lessonId={lessonId}
            host={audience === "teacher"}
            refreshKey={room.pings}
            onChanged={room.notifyHands}
          />
          {!room.simulated ? (
            <div className="classroom-devices">
              <label>
                Microphone
                <select
                  onChange={(e) => void room.chooseDevice("microphone", e.target.value)}
                  defaultValue=""
                >
                  <option value="">Default microphone</option>
                  {room.devices.microphones.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {deviceLabel(d, i, "microphone")}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Camera
                <select
                  onChange={(e) => void room.chooseDevice("camera", e.target.value)}
                  defaultValue=""
                >
                  <option value="">Default camera</option>
                  {room.devices.cameras.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {deviceLabel(d, i, "camera")}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** One person's video (or their initial) and their name, with microphone and connection state. */
function Tile({ tile, volume }: { tile: ClassroomTile; volume: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
  }, [volume]);
  useEffect(() => {
    const v = video.current;
    const t = tile.video;
    if (v && t) {
      t.attach(v);
      return () => {
        t.detach(v);
      };
    }
    return undefined;
  }, [tile.video]);
  useEffect(() => {
    const a = audio.current;
    const t = tile.audio;
    if (a && t) {
      t.attach(a);
      return () => {
        t.detach(a);
      };
    }
    return undefined;
  }, [tile.audio]);

  return (
    <div
      className={`classroom-tile${tile.isSpeaking ? " is-speaking" : ""}`}
      role="group"
      aria-label={tile.isLocal ? "You" : tile.name}
    >
      {tile.camOn && tile.video ? (
        <video ref={video} autoPlay playsInline muted className="classroom-video" />
      ) : (
        <span className="classroom-initial" aria-hidden="true">
          {tile.name.slice(0, 1).toUpperCase()}
        </span>
      )}
      {!tile.isLocal ? <audio ref={audio} autoPlay /> : null}
      <div className="classroom-name">
        {tile.micOn ? <Mic aria-label="Microphone on" /> : <MicOff aria-label="Microphone off" />}
        <span>{tile.isLocal ? `${tile.name} (you)` : tile.name}</span>
        {tile.quality === "poor" || tile.quality === "lost" ? (
          <StatusPill tone="warning">Weak connection</StatusPill>
        ) : null}
      </div>
    </div>
  );
}

/** The shared screen, big, with who is sharing. Nothing is shown when nobody shares. */
function SharedScreen({ tile }: { tile: ClassroomTile | null }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = video.current;
    const t = tile?.screen;
    if (v && t) {
      t.attach(v);
      return () => {
        t.detach(v);
      };
    }
    return undefined;
  }, [tile?.screen]);
  if (!tile?.sharing) return null;
  return (
    <figure className="classroom-screen" aria-label="Shared screen">
      {tile.screen ? (
        <video ref={video} autoPlay playsInline muted className="classroom-screen-video" />
      ) : (
        <div className="classroom-screen-demo">Demo mode: a shared screen would appear here.</div>
      )}
      <figcaption>
        {tile.isLocal ? "You are sharing your screen" : `${tile.name} is sharing their screen`}
      </figcaption>
    </figure>
  );
}
