"use client";

import { useEffect, useRef, useState } from "react";
import { postJson, signedUpload, videoDuration } from "@/components/album/media-client";
import { MAX_VIDEO_BYTES, formatVideoLength, videoTooLongError } from "@/lib/media/limits";
import { canRecordInBrowser, formatTimer, mustStopRecording, pickRecorderMime, recordingExtension } from "./video-record";

const MESSAGE_MAX = 1000;
const SEND_FAILED = "Не успеа испраќањето на честитката. Обидете се повторно.";
const MESSAGE_REQUIRED = "Напишете порака.";
const VIDEO_TOO_LARGE = "Видеото е преголемо (најмногу 500 MB).";
const CAMERA_FAILED = "Не успеавме да ја отвориме камерата. Дозволете пристап до камерата и микрофонот, или снимете со камерата на уредот.";
const ALREADY_SENT = "Веќе испративте честитка. Ви благодариме!";

const inputClass = "w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-[16px]";
const labelClass = "mb-1 block text-sm text-neutral-600";

/**
 * 0151: the greeting a guest sends back with their RSVP, whatever they
 * answered. `sender` names the guest: their personal link's token, or the
 * ticket the RSVP just returned on the shared link. One per guest.
 */
export function InvitationGreeting({
  slug,
  accentColor,
  coupleNames,
  sender,
  videoSeconds,
  alreadySent,
}: {
  slug: string;
  accentColor: string;
  coupleNames?: string;
  sender: { guest_token: string } | { ticket: string };
  /** Longest video allowed: 0 = no video, null = no length limit. */
  videoSeconds: number | null;
  alreadySent: boolean;
}) {
  const [message, setMessage] = useState("");
  const [video, setVideo] = useState<{ file: File; seconds: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(alreadySent);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [cameraRefused, setCameraRefused] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const liveRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startingRef = useRef(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  function stopStream() {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  // The preview's object URL follows the chosen video and is released with it.
  useEffect(() => {
    if (!video) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(video.file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [video]);

  // Leaving the page mid-recording must switch the camera off.
  useEffect(
    () => () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      stopStream();
    },
    [],
  );

  // The live picture appears once the recording panel is on screen.
  useEffect(() => {
    if (recording && liveRef.current && streamRef.current) liveRef.current.srcObject = streamRef.current;
  }, [recording]);

  if (sent) {
    return (
      <p className="mt-6 border-t pt-5 text-center font-medium text-neutral-800" style={{ borderColor: accentColor }} role="status">
        Ви благодариме! Вашата честитка е испратена.
      </p>
    );
  }

  async function pickVideo(file: File | undefined) {
    setError(null);
    setVideo(null);
    if (!file) return;
    if (file.size > MAX_VIDEO_BYTES) return setError(VIDEO_TOO_LARGE);
    const measured = await videoDuration(file);
    const seconds = Number.isFinite(measured) ? measured : null;
    if (videoSeconds !== null && seconds !== null && seconds > videoSeconds) return setError(videoTooLongError(videoSeconds));
    setCameraRefused(false);
    setVideo({ file, seconds });
  }

  /** "СНИМИ ВИДЕО": the camera in the page, or the phone's camera app where the browser can't record. */
  async function startRecording() {
    // A second tap while the camera permission is pending must not start a second stream.
    if (startingRef.current || recorderRef.current) return;
    startingRef.current = true;
    try {
      await startRecordingNow();
    } finally {
      startingRef.current = false;
    }
  }
  async function startRecordingNow() {
    setError(null);
    if (!canRecordInBrowser({ MediaRecorder: typeof MediaRecorder === "undefined" ? undefined : MediaRecorder, mediaDevices: navigator.mediaDevices })) {
      cameraInputRef.current?.click();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: true });
    } catch {
      // The browser only opens a file picker from a tap, and this one is spent
      // on the permission question: the message comes with its own button.
      setCameraRefused(true);
      return setError(CAMERA_FAILED);
    }
    setCameraRefused(false);
    const mime = pickRecorderMime((type) => MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000 } : { videoBitsPerSecond: 2_500_000 });
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      cameraInputRef.current?.click();
      return;
    }
    streamRef.current = stream;
    recorderRef.current = recorder;
    const chunks: Blob[] = [];
    let bytes = 0;
    const startedAt = Date.now();
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        chunks.push(e.data);
        bytes += e.data.size;
      }
    };
    recorder.onstop = () => {
      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      stopStream();
      setRecording(false);
      // Without codec parameters: the bucket lists plain types ("video/webm").
      const type = (recorder.mimeType || mime || "video/webm").split(";")[0];
      const blob = new Blob(chunks, { type });
      if (blob.size > MAX_VIDEO_BYTES) return setError(VIDEO_TOO_LARGE);
      const file = new File([blob], `честитка.${recordingExtension(type)}`, { type });
      // A recording's own length is the timer's: a browser can't read it from a webm.
      setVideo({ file, seconds: videoSeconds === null ? seconds : Math.min(seconds, videoSeconds) });
    };
    setVideo(null);
    setElapsed(0);
    setRecording(true);
    recorder.start(1000);
    timerRef.current = setInterval(() => {
      const secs = (Date.now() - startedAt) / 1000;
      setElapsed(secs);
      if (mustStopRecording(secs, bytes, videoSeconds, MAX_VIDEO_BYTES) && recorder.state !== "inactive") recorder.stop();
    }, 250);
  }

  function finishRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function cancelRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
    }
    stopStream();
    setRecording(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!message.trim()) return setError(MESSAGE_REQUIRED);
    setBusy(true);
    try {
      const videoPath = video ? await signedUpload(`/api/invite/${slug}/greetings/video`, video.file, { ...sender, seconds: video.seconds }) : null;
      await postJson(`/api/invite/${slug}/greetings`, { ...sender, message: message.trim(), video_path: videoPath }, SEND_FAILED);
      setSent(true);
    } catch (err) {
      const text = (err as Error).message || SEND_FAILED;
      if (text === ALREADY_SENT) setSent(true);
      else setError(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-6 space-y-4 border-t pt-5 text-left" style={{ borderColor: accentColor }}>
      <div className="text-center">
        <p className="font-medium text-neutral-800">Испратете честитка{coupleNames ? ` за ${coupleNames}` : ""}</p>
        <p className="mt-1 text-sm text-neutral-600">
          {videoSeconds === 0 ? "Напишете им порака." : "Напишете им порака, а ако сакате снимете и кратко видео."}
        </p>
      </div>

      <div>
        <label className={labelClass} htmlFor="greeting-message">
          Порака
        </label>
        <textarea
          id="greeting-message"
          className={inputClass}
          value={message}
          maxLength={MESSAGE_MAX}
          rows={4}
          onChange={(e) => setMessage(e.target.value)}
        />
        <p className="mt-1 text-right text-xs text-neutral-600">
          {message.length} / {MESSAGE_MAX}
        </p>
      </div>

      {videoSeconds !== 0 ? (
        <div>
          <p className={labelClass}>
            Видео честитка ({videoSeconds === null ? "не е задолжително" : `до ${formatVideoLength(videoSeconds)}, не е задолжително`})
          </p>

          {recording ? (
            <div className="space-y-2">
              <video ref={liveRef} autoPlay muted playsInline className="w-full rounded-lg bg-black" />
              <p className="text-center text-sm font-semibold text-red-700" role="timer" aria-live="off">
                ● {formatTimer(elapsed)}
                {videoSeconds !== null ? ` / ${formatTimer(videoSeconds)}` : ""}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={finishRecording} className="min-h-11 flex-1 rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: accentColor }}>
                  СТОП
                </button>
                <button type="button" onClick={cancelRecording} className="min-h-11 rounded-lg border px-4 py-2 text-sm" style={{ borderColor: accentColor, color: accentColor }}>
                  Откажи
                </button>
              </div>
            </div>
          ) : video && previewUrl ? (
            <div className="space-y-2">
              <video src={previewUrl} controls playsInline className="w-full rounded-lg bg-black" />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void startRecording()} className="min-h-11 flex-1 rounded-lg border px-4 py-2 text-sm font-semibold" style={{ borderColor: accentColor, color: accentColor }}>
                  Сними повторно
                </button>
                <button type="button" onClick={() => setVideo(null)} className="min-h-11 rounded-lg border px-4 py-2 text-sm" style={{ borderColor: accentColor, color: accentColor }}>
                  Отстрани
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button type="button" onClick={() => void startRecording()} className="min-h-11 flex-1 rounded-lg border px-3 py-2 text-sm font-semibold tracking-wide" style={{ borderColor: accentColor, color: accentColor }}>
                СНИМИ ВИДЕО
              </button>
              <button type="button" onClick={() => uploadInputRef.current?.click()} className="min-h-11 flex-1 rounded-lg border px-3 py-2 text-sm font-semibold tracking-wide" style={{ borderColor: accentColor, color: accentColor }}>
                ПРИКАЧИ ВИДЕО
              </button>
            </div>
          )}

          {/* Where the browser can't record itself, "СНИМИ ВИДЕО" opens the phone's camera app through this. */}
          <input ref={cameraInputRef} type="file" accept="video/*" capture="user" hidden aria-hidden tabIndex={-1} onChange={(e) => { void pickVideo(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={uploadInputRef} type="file" accept="video/*" hidden aria-hidden tabIndex={-1} onChange={(e) => { void pickVideo(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      ) : null}

      {error ? (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      {cameraRefused && !video && !recording ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            cameraInputRef.current?.click();
          }}
          className="min-h-11 w-full rounded-lg border px-4 py-2 text-sm font-semibold"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          Сними со камерата на уредот
        </button>
      ) : null}
      <button
        type="submit"
        disabled={busy || recording}
        className="min-h-11 w-full rounded-lg px-4 py-2.5 font-semibold text-white disabled:opacity-60"
        style={{ background: accentColor }}
      >
        {busy ? "Се испраќа…" : "Испрати честитка"}
      </button>
    </form>
  );
}
