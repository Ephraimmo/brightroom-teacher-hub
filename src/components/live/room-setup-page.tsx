import { Camera, Mic, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { SectionHeader } from "@/components/design/page-header";
import { StatusPill } from "@/components/design/status-pill";
import { TeacherWorkspace } from "@/components/teacher/teacher-workspace";
import { Button } from "@/components/ui/button";
import { deviceLabel } from "@/domain/classroom";
import {
  asBool,
  echoAdvice,
  levelText,
  RISK_TEXT,
  SETUP_STEPS,
  setupError,
  type AppliedAudioSettings,
  type RoomSituation,
} from "@/domain/room-setup";

/** Teacher → Room setup: test the microphone, speakers and camera before a lesson (P6-10). */
export function RoomSetupPage() {
  const [applied, setApplied] = useState<AppliedAudioSettings>({
    echoCancellation: null,
    noiseSuppression: null,
    autoGainControl: null,
  });
  const [situation, setSituation] = useState<Omit<RoomSituation, "echoCancellation">>({
    headset: false,
    roomSpeakers: false,
    roomMicrophone: false,
  });
  const advice = echoAdvice({ ...situation, echoCancellation: applied.echoCancellation });
  const risk = RISK_TEXT[advice.risk];

  return (
    <TeacherWorkspace
      title="Room setup"
      description="Test your microphone, speakers and camera before a lesson, and see how to avoid echo and feedback when learners are both in the room and online."
      sample={false}
    >
      <section className="workspace-panel" aria-labelledby="setup-steps-title">
        <SectionHeader
          eyebrow="BEFORE YOUR LESSON"
          title={<span id="setup-steps-title">Five steps</span>}
        />
        <ol className="setup-steps">
          {SETUP_STEPS.map((s) => (
            <li key={s.title}>
              <strong>{s.title}</strong>
              <small>{s.detail}</small>
            </li>
          ))}
        </ol>
      </section>
      <MicrophoneTest onApplied={setApplied} applied={applied} />
      <SpeakerTest />
      <CameraTest />
      <section className="workspace-panel" aria-labelledby="echo-title">
        <SectionHeader eyebrow="ECHO AND FEEDBACK" title={<span id="echo-title">Your room</span>} />
        <fieldset className="contact-choices">
          <legend>Tell us about the room</legend>
          {(
            [
              ["headset", "I wear a headset or earphones"],
              ["roomSpeakers", "Remote learners' voices play through speakers in the room"],
              ["roomMicrophone", "I use a separate room microphone for the class"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={situation[key]}
                onChange={(e) => setSituation({ ...situation, [key]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="sent-notice-meta">
          <StatusPill tone={risk.tone}>{risk.label}</StatusPill>
        </div>
        <ul className="plan-features" aria-label="Why">
          {advice.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <strong>What to do</strong>
        <ul className="plan-features" aria-label="What to do">
          {advice.fixes.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </section>
    </TeacherWorkspace>
  );
}

function useDevices(kind: "audioinput" | "audiooutput" | "videoinput") {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const refresh = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter((d) => d.kind === kind));
    } catch {
      setDevices([]);
    }
  }, [kind]);
  useEffect(() => {
    void refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
  }, [refresh]);
  return { devices, refresh };
}

function MicrophoneTest({
  applied,
  onApplied,
}: {
  applied: AppliedAudioSettings;
  onApplied: (a: AppliedAudioSettings) => void;
}) {
  const { devices, refresh } = useDevices("audioinput");
  const [deviceId, setDeviceId] = useState("");
  const [echo, setEcho] = useState(true);
  const [level, setLevel] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef<(() => void) | null>(null);

  const start = async () => {
    setError(null);
    stop.current?.();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          echoCancellation: echo,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const track = stream.getAudioTracks()[0];
      const s = track?.getSettings();
      onApplied({
        echoCancellation: asBool(s?.echoCancellation),
        noiseSuppression: asBool(s?.noiseSuppression),
        autoGainControl: asBool(s?.autoGainControl),
      });
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let frame = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        setLevel(Math.sqrt(sum / data.length));
        frame = requestAnimationFrame(tick);
      };
      tick();
      setRunning(true);
      void refresh();
      stop.current = () => {
        cancelAnimationFrame(frame);
        for (const t of stream.getTracks()) t.stop();
        void ctx.close();
        setRunning(false);
        setLevel(0);
      };
    } catch (e) {
      setError(setupError(e));
    }
  };
  useEffect(() => () => stop.current?.(), []);

  return (
    <section className="workspace-panel" aria-labelledby="mic-title">
      <SectionHeader
        eyebrow="MICROPHONE"
        title={<span id="mic-title">Test your microphone</span>}
      />
      <div className="classroom-devices">
        <label>
          Microphone
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Default microphone</option>
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {deviceLabel(d, i, "microphone")}
              </option>
            ))}
          </select>
        </label>
        <label className="timetable-check">
          <input type="checkbox" checked={echo} onChange={(e) => setEcho(e.target.checked)} />
          Echo cancellation
        </label>
      </div>
      <div className="timetable-slot-actions">
        <Button type="button" size="sm" onClick={() => void start()}>
          <Mic aria-hidden="true" /> {running ? "Test again" : "Start the test"}
        </Button>
        {running ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => stop.current?.()}>
            Stop
          </Button>
        ) : null}
      </div>
      <div
        className="level-meter"
        role="meter"
        aria-label="Microphone level"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(level * 200, 100))}
      >
        <span style={{ width: `${Math.min(level * 200, 100)}%` }} />
      </div>
      {running ? <p role="status">{levelText(level)}</p> : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {running ? (
        <p className="form-hint">
          Your browser applied: echo cancellation{" "}
          {applied.echoCancellation === null ? "unknown" : applied.echoCancellation ? "on" : "off"},
          noise suppression{" "}
          {applied.noiseSuppression === null ? "unknown" : applied.noiseSuppression ? "on" : "off"},
          automatic volume{" "}
          {applied.autoGainControl === null ? "unknown" : applied.autoGainControl ? "on" : "off"}.
        </p>
      ) : null}
    </section>
  );
}

function SpeakerTest() {
  const { devices } = useDevices("audiooutput");
  const [deviceId, setDeviceId] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const play = async () => {
    setNote(null);
    const ctx = new AudioContext();
    try {
      const withSink = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
      if (deviceId) {
        if (withSink.setSinkId) await withSink.setSinkId(deviceId);
        else
          setNote(
            "Your browser can't choose a speaker here, so the sound plays from the system's default speaker.",
          );
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 440;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.2);
      osc.onended = () => void ctx.close();
    } catch (e) {
      setNote(setupError(e));
      void ctx.close();
    }
  };

  return (
    <section className="workspace-panel" aria-labelledby="speaker-title">
      <SectionHeader
        eyebrow="SPEAKERS"
        title={<span id="speaker-title">Test your speakers</span>}
      />
      <div className="classroom-devices">
        <label>
          Speaker
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">System default speaker</option>
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label.trim() || `Speaker ${i + 1}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="timetable-slot-actions">
        <Button type="button" size="sm" onClick={() => void play()}>
          <Volume2 aria-hidden="true" /> Play a test sound
        </Button>
      </div>
      {note ? <p className="form-hint">{note}</p> : null}
      <p className="form-hint">
        If you can't hear it, check the speaker's own volume and that your computer isn't muted.
      </p>
    </section>
  );
}

function CameraTest() {
  const { devices, refresh } = useDevices("videoinput");
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);

  const stop = useCallback(() => {
    for (const t of stream.current?.getTracks() ?? []) t.stop();
    stream.current = null;
    setOn(false);
  }, []);
  const start = async () => {
    setError(null);
    stop();
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId } } : true,
      });
      stream.current = s;
      if (video.current) video.current.srcObject = s;
      setOn(true);
      void refresh();
    } catch (e) {
      setError(setupError(e));
    }
  };
  useEffect(() => stop, [stop]);

  return (
    <section className="workspace-panel" aria-labelledby="camera-title">
      <SectionHeader eyebrow="CAMERA" title={<span id="camera-title">Test your camera</span>} />
      <div className="classroom-devices">
        <label>
          Camera
          <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Default camera</option>
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {deviceLabel(d, i, "camera")}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="timetable-slot-actions">
        <Button type="button" size="sm" onClick={() => void start()}>
          <Camera aria-hidden="true" /> {on ? "Restart the camera" : "Show my camera"}
        </Button>
        {on ? (
          <Button type="button" size="sm" variant="ghost" onClick={stop}>
            Stop
          </Button>
        ) : null}
      </div>
      <video
        ref={video}
        autoPlay
        playsInline
        muted
        className={`camera-preview${on ? "" : " is-off"}`}
        aria-label="Camera preview"
      />
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
