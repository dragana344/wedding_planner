// Pure helpers for recording a greeting video in the browser (A3).

/** The formats the server accepts (see lib/media/sniff.ts), best first. */
const RECORDER_TYPES = ["video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

/** The first recorder format this browser supports, or "" to let it choose. */
export function pickRecorderMime(isSupported: (type: string) => boolean): string {
  return RECORDER_TYPES.find((type) => isSupported(type)) ?? "";
}

/** File extension for a recorded blob's type: "mp4" or "webm". */
export function recordingExtension(mime: string): "mp4" | "webm" {
  return mime.startsWith("video/mp4") ? "mp4" : "webm";
}

/** "0:07", "1:05": the running timer of a recording. */
export function formatTimer(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Whether a recording must stop now: its length limit (null = none) or the size cap is reached. */
export function mustStopRecording(elapsedSeconds: number, bytesSoFar: number, limitSeconds: number | null, maxBytes: number): boolean {
  return (limitSeconds !== null && elapsedSeconds >= limitSeconds) || bytesSoFar >= maxBytes;
}

/** True where the browser can record from the camera itself (else the phone's own camera app is used through a file input). */
export function canRecordInBrowser(env: { MediaRecorder?: unknown; mediaDevices?: { getUserMedia?: unknown } | undefined }): boolean {
  return typeof env.MediaRecorder === "function" && typeof env.mediaDevices?.getUserMedia === "function";
}
