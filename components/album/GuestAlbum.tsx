"use client";

import { useCallback, useEffect, useState } from "react";
import { MAX_VIDEO_BYTES, formatVideoLength, videoTooLongError } from "@/lib/media/limits";
import {
  PhotoProcessError,
  RequestError,
  compressImage,
  postJson as post,
  signedUpload,
  type UploadStart,
  uploadErrorMessage,
  videoDuration,
} from "@/components/album/media-client";

const PARALLEL_UPLOADS = 3;
const NAME_KEY = "album-uploader-name";

const VIDEO_TOO_LARGE = "Видеото е преголемо (најмногу 500 MB).";
const VIDEOS_OFF = "Видеа не може да се прикачат за овој настан. Изберете фотографии.";
const DELETE_FAILED = "Не успеа бришењето. Обидете се повторно.";

/** A file the guest's browser refused before upload: only that file is skipped. */
class SkippedFile extends Error {}

type Kind = "photo" | "video";

/** A file whose bytes are already in Storage: only the confirm step is left to do again. */
type Uploaded = { path: string; width?: number; height?: number };

/**
 * A file that didn't get through and can be tried again. `waiting`: an upload
 * limit was reached, nothing is wrong with it. `uploaded`: the file itself
 * arrived and only its confirmation failed, so a retry confirms that same
 * upload instead of sending the file (and counting an upload) a second time.
 */
export type FailedFile = { key: number; file: Pick<File, "name">; reason: string; waiting: boolean; uploaded?: Uploaded };
/** A file this browser can't send at all (too long, too big, not readable): listed, not retried. */
export type SkippedEntry = { key: number; name: string; reason: string };

/** One of this device's own uploads, as GET /api/e/<token>/mine returns it. */
export type OwnUpload = { id: string; kind: Kind; url: string; createdAt: string };

function readSavedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // private mode: the name just isn't remembered
  }
}

function isVideo(file: File): boolean {
  return file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
}

/** The confirm step did not go through; `uploaded` is what a retry confirms again. */
class ConfirmFailed extends Error {
  constructor(
    readonly reason: unknown,
    readonly uploaded: Uploaded,
  ) {
    super("confirm failed");
  }
}

/**
 * A new device gets its cookie with its first upload start (opening the page
 * sets none). Until one start has been answered, starts go one at a time, so
 * every file of a first batch is confirmed with the same cookie and shows up
 * under "Вашите прикачени". A first start refused by a limit was counted on
 * the hall's shared address (it had no cookie yet): it is asked once more,
 * now counted on this device.
 */
export function createStartGate(): UploadStart {
  let known = false;
  let chain: Promise<unknown> = Promise.resolve();
  return <T,>(run: () => Promise<T>): Promise<T> => {
    if (known) return run();
    const mine = chain.then(async () => {
      if (known) return run();
      try {
        const result = await run();
        known = true;
        return result;
      } catch (err) {
        // No answer at all: no cookie yet either, the next start goes alone again.
        if (!(err instanceof RequestError)) throw err;
        known = true;
        if (err.status !== 429) throw err;
        return run();
      }
    });
    chain = mine.catch(() => undefined);
    return mine;
  };
}

/**
 * Confirms an upload, then it is in the album. With `uploaded` (a retry after
 * a failed confirm) only the confirm is done again — the server answers the
 * same if the first one did land. If it refuses that upload (the file is no
 * longer waiting there), the file is sent again from the start.
 */
async function sendFile(confirmUrl: string, uploaderName: string | null, uploaded: Uploaded | undefined, upload: () => Promise<Uploaded>) {
  const confirm = async (u: Uploaded) => {
    try {
      await post(confirmUrl, { path: u.path, consent: true, uploader_name: uploaderName, width: u.width, height: u.height });
    } catch (err) {
      throw new ConfirmFailed(err, u);
    }
  };
  if (uploaded) {
    try {
      return await confirm(uploaded);
    } catch (err) {
      const refused = err instanceof ConfirmFailed && err.reason instanceof RequestError && err.reason.status !== 429;
      if (!refused) throw err;
    }
  }
  await confirm(await upload());
}

/** Sends one photo: compressed in the browser, uploaded, then confirmed. */
function uploadPhoto(token: string, file: File, uploaderName: string | null, start: UploadStart, uploaded?: Uploaded) {
  return sendFile(`/api/e/${token}/photos/confirm`, uploaderName, uploaded, async () => {
    const photo = await compressImage(file);
    const path = await signedUpload(`/api/e/${token}/photos`, photo.blob, {}, start);
    return { path, width: photo.width, height: photo.height };
  });
}

/** Sends one video as it is, after checking size and the package's length. */
function uploadVideo(token: string, file: File, uploaderName: string | null, videoSeconds: number | null, start: UploadStart, uploaded?: Uploaded) {
  return sendFile(`/api/e/${token}/videos/confirm`, uploaderName, uploaded, async () => {
    if (videoSeconds === 0) throw new SkippedFile(VIDEOS_OFF);
    if (file.size > MAX_VIDEO_BYTES) throw new SkippedFile(VIDEO_TOO_LARGE);
    const measured = await videoDuration(file);
    const seconds = Number.isFinite(measured) ? measured : null;
    if (videoSeconds !== null && seconds !== null && seconds > videoSeconds) throw new SkippedFile(videoTooLongError(videoSeconds));
    return { path: await signedUpload(`/api/e/${token}/videos`, file, { seconds }, start) };
  });
}

/** "38 прикачени, 2 не успеаја, 3 чекаат". */
function summary(uploaded: number, failed: FailedFile[]): string {
  const waiting = failed.filter((f) => f.waiting).length;
  const broken = failed.length - waiting;
  const parts = [`${uploaded} прикачени`];
  if (broken > 0) parts.push(broken === 1 ? "1 не успеа" : `${broken} не успеаја`);
  if (waiting > 0) parts.push(waiting === 1 ? "1 чека" : `${waiting} чекаат`);
  return parts.join(", ");
}

/**
 * The end of a batch: how many got through, the ones waiting for an upload
 * limit (a calm notice, never an error), the ones that failed with the reason
 * and "Обиди се повторно" for both, and the ones that can't be uploaded at all.
 */
export function UploadResult({
  uploaded,
  failed,
  skipped,
  canRetry = true,
  onRetry,
}: {
  uploaded: number;
  failed: FailedFile[];
  skipped: SkippedEntry[];
  /** False once the guest unticks the consent box: nothing more is sent without it. */
  canRetry?: boolean;
  onRetry: () => void;
}) {
  const waiting = failed.filter((f) => f.waiting);
  const broken = failed.filter((f) => !f.waiting);
  return (
    <div className="ga-result">
      <p className="ga-progress">{summary(uploaded, failed)}</p>

      {waiting.length > 0 && (
        <div className="ga-notice">
          {/* The limit's own message, once per kind (photos, videos). */}
          {Array.from(new Set(waiting.map((f) => f.reason))).map((text) => (
            <p key={text}>{text}</p>
          ))}
          <ul className="ga-files" aria-label="Чекаат">
            {waiting.map((f) => (
              <li key={f.key}>{f.file.name}</li>
            ))}
          </ul>
        </div>
      )}

      {broken.length > 0 && (
        <div className="ga-problems">
          <p className="ga-list-title">Не успеаја:</p>
          <ul className="ga-files" aria-label="Не успеаја">
            {broken.map((f) => (
              <li key={f.key}>
                <span className="ga-file-name">{f.file.name}</span>
                <span className="ga-file-reason">{f.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {failed.length > 0 && (
        <button type="button" className="ga-button ga-button-quiet" onClick={onRetry} disabled={!canRetry}>
          Обиди се повторно
        </button>
      )}

      {skipped.length > 0 && (
        <div className="ga-problems">
          <p className="ga-list-title">Не може да се прикачат:</p>
          <ul className="ga-files" aria-label="Не може да се прикачат">
            {skipped.map((f) => (
              <li key={f.key}>
                <span className="ga-file-name">{f.name}</span>
                <span className="ga-file-reason">{f.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

let nextKey = 0;

function MediaUpload({
  token,
  videoSeconds,
  onUploaded,
}: {
  token: string;
  videoSeconds: number | null;
  /** Something was added (or may have been): "Вашите прикачени" is read again. */
  onUploaded: () => void;
}) {
  const [consent, setConsent] = useState(false);
  const [name, setName] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Files added since the guest last chose some; null until the first batch ends. */
  const [uploaded, setUploaded] = useState<number | null>(null);
  const [failed, setFailed] = useState<(FailedFile & { file: File })[]>([]);
  const [skipped, setSkipped] = useState<SkippedEntry[]>([]);
  const [start] = useState(createStartGate);
  const withVideo = videoSeconds !== 0;
  const what = withVideo ? "фотографии и видеа" : "фотографии";

  // After mount, so the server-rendered and first client render agree.
  useEffect(() => setName(readSavedName()), []);

  /**
   * Sends every file on its own: one that fails, for whatever reason, is
   * noted and the rest carry on (decision 1b). `retry` sends the failed ones
   * again and adds to the running count; a new choice starts the count over
   * and keeps earlier failures in the list, so they can still be retried.
   */
  async function uploadAll(files: { file: File; uploaded?: Uploaded }[], retry: boolean) {
    if (files.length === 0) return;
    setBusy(true);
    saveName(name.trim());
    const uploaderName = name.trim() || null;
    setProgress({ done: 0, total: files.length });

    let done = 0;
    let ok = 0;
    const nowFailed: (FailedFile & { file: File })[] = [];
    const nowSkipped: SkippedEntry[] = [];
    // Once a kind hits its limit, the rest of that kind wait without asking the server again.
    const limited = new Map<Kind, string>();

    const queue = [...files];
    const worker = async () => {
      while (queue.length) {
        const { file, uploaded } = queue.shift()!;
        const kind: Kind = isVideo(file) ? "video" : "photo";
        const key = nextKey++;
        // A file that only needs confirming starts no upload, so the limit doesn't hold it back.
        if (limited.has(kind) && !uploaded) {
          nowFailed.push({ key, file, reason: limited.get(kind)!, waiting: true });
        } else {
          try {
            if (kind === "video") await uploadVideo(token, file, uploaderName, videoSeconds, start, uploaded);
            else await uploadPhoto(token, file, uploaderName, start, uploaded);
            ok += 1;
            // The first one through: a new device sees "Вашите прикачени" without waiting for the whole batch.
            if (ok === 1) onUploaded();
          } catch (thrown) {
            const err = thrown instanceof ConfirmFailed ? thrown.reason : thrown;
            if (err instanceof PhotoProcessError || err instanceof SkippedFile) {
              nowSkipped.push({ key, name: file.name, reason: err.message });
            } else {
              const waiting = err instanceof RequestError && err.status === 429;
              const reason = uploadErrorMessage(err);
              if (waiting) limited.set(kind, reason);
              nowFailed.push({ key, file, reason, waiting, uploaded: thrown instanceof ConfirmFailed ? thrown.uploaded : undefined });
            }
          }
        }
        done += 1;
        setProgress({ done, total: files.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_UPLOADS, files.length) }, worker));

    setUploaded((before) => (retry ? (before ?? 0) : 0) + ok);
    setFailed((before) => (retry ? nowFailed : [...before, ...nowFailed]));
    setSkipped((before) => (retry ? [...before, ...nowSkipped] : nowSkipped));
    setProgress(null);
    setBusy(false);
    // Also after a batch where nothing seemed to get through: a confirmation whose answer was lost still added its file.
    onUploaded();
  }

  return (
    <section className="ga-card" aria-labelledby="ga-photos-title">
      <h2 id="ga-photos-title" className="ga-h2">Прикачи {what}</h2>
      <p className="ga-note">
        Споделете ги вашите {what} од славењето. Може да изберете повеќе одеднаш.
        {withVideo && videoSeconds !== null ? ` Видеата можат да бидат до ${formatVideoLength(videoSeconds)}.` : ""}
      </p>

      <label className="ga-label" htmlFor="ga-name">Вашето име (не е задолжително)</label>
      <input id="ga-name" className="ga-input" value={name} maxLength={120} autoComplete="name" onChange={(e) => setName(e.target.value)} />

      <label className="ga-check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>Се согласувам {withVideo ? "фотографиите и видеата да бидат прикажани" : "фотографијата да биде прикажана"} во албумот</span>
      </label>

      <label className={`ga-button${!consent || busy ? " is-disabled" : ""}`} htmlFor="ga-files">
        {busy ? "Се прикачува…" : `Изберете ${what}`}
      </label>
      <input
        id="ga-files"
        className="ga-file"
        type="file"
        accept={withVideo ? "image/*,video/*" : "image/*"}
        multiple
        disabled={!consent || busy}
        aria-label={`Изберете ${what}`}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void uploadAll(
            files.map((file) => ({ file })),
            false,
          );
        }}
      />

      <div aria-live="polite">
        {progress && (
          <p className="ga-progress">
            {progress.done} / {progress.total}
          </p>
        )}
        {!busy && uploaded !== null && (
          <UploadResult
            uploaded={uploaded}
            failed={failed}
            skipped={skipped}
            canRetry={consent}
            onRetry={() => void uploadAll(failed.map(({ file, uploaded }) => ({ file, uploaded })), true)}
          />
        )}
      </div>
    </section>
  );
}

/**
 * "Вашите прикачени" (decision 1c): what this device added to the album, each
 * with a delete button. Other guests' uploads never come here, and a file
 * the couple deleted is simply not in the list any more.
 */
function useOwnUploads(token: string) {
  const [items, setItems] = useState<OwnUpload[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(`/api/e/${token}/mine`);
      if (!res.ok) return;
      const data = (await res.json()) as { items?: OwnUpload[]; hasMore?: boolean };
      setItems(data.items ?? []);
      setHasMore(Boolean(data.hasMore));
    } catch {
      // The list just stays as it was.
    }
  }, [token]);

  // Sets no cookie: a device that never uploaded gets an empty list and stays unknown.
  useEffect(() => {
    void load();
  }, [load]);

  async function loadMore() {
    const oldest = items[items.length - 1];
    if (!oldest) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/e/${token}/mine?before=${encodeURIComponent(oldest.createdAt)}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { items: OwnUpload[]; hasMore: boolean };
      setItems((list) => [...list, ...data.items]);
      setHasMore(data.hasMore);
    } catch {
      setError("Не успеа вчитувањето. Обидете се повторно.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function remove(item: OwnUpload) {
    if (!window.confirm(`Да се избрише ${item.kind === "video" ? "ова видео" : "оваа фотографија"}? Ова не може да се врати.`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/e/${token}/mine/${item.id}`, { method: "DELETE" });
      // 404: already gone (the couple deleted it meanwhile) — the same result for the guest.
      if (!res.ok && res.status !== 404) return setError(DELETE_FAILED);
      setItems((list) => list.filter((i) => i.id !== item.id));
    } catch {
      setError(DELETE_FAILED);
    }
  }

  return { items, hasMore, error, loadingMore, reload: load, loadMore, remove };
}

/** The list itself; nothing is rendered until this device has added something. */
export function OwnUploads({
  items,
  hasMore = false,
  loadingMore = false,
  error = null,
  onDelete,
  onLoadMore,
}: {
  items: OwnUpload[];
  hasMore?: boolean;
  loadingMore?: boolean;
  error?: string | null;
  onDelete: (item: OwnUpload) => void;
  onLoadMore?: () => void;
}) {
  if (items.length === 0) return null;
  return (
    <section className="ga-card" aria-labelledby="ga-mine-title">
      <h2 id="ga-mine-title" className="ga-h2">Вашите прикачени</h2>
      <p className="ga-note">Ова е она што го прикачивте од овој уред. Другите гости не го гледаат. Може да избришете што сакате.</p>
      <ul className="ga-mine">
        {items.map((item) => (
          <li key={item.id} className="ga-mine-item">
            <span className="ga-mine-thumb">
              {item.kind === "video" ? (
                <>
                  {/* The first frame as the thumbnail. */}
                  <video src={`${item.url}#t=0.1`} preload="metadata" muted playsInline aria-label="Видео" />
                  <span className="ga-video-badge" aria-hidden>
                    ▶ Видео
                  </span>
                </>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- signed Storage URL, not optimisable
                <img src={item.url} alt="Фотографија" loading="lazy" decoding="async" />
              )}
            </span>
            <button type="button" className="ga-delete" onClick={() => onDelete(item)}>
              Избриши
            </button>
          </li>
        ))}
      </ul>
      {hasMore && (
        <button type="button" className="ga-button ga-button-quiet" onClick={onLoadMore} disabled={loadingMore}>
          {loadingMore ? "Се вчитува…" : "Прикажи уште"}
        </button>
      )}
      {error && (
        <p className="ga-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Which parts of the page the event's package includes (admin spec §4.4). */
export type GuestAlbumFeatures = {
  photos: boolean;
  /** The longest video a guest may add: 0 = photos only, null = no length limit (max_video_seconds, 0151). */
  videoSeconds: number | null;
};

const ALL_FEATURES: GuestAlbumFeatures = { photos: true, videoSeconds: null };

/** Shown to guests instead of the upload form when the album is not in the package. */
function PhotosUnavailable() {
  return (
    <section className="ga-card" aria-labelledby="ga-photos-title" role="status">
      <h2 id="ga-photos-title" className="ga-h2">Прикачи фотографии</h2>
      <p className="ga-note">Споделувањето фотографии не е вклучено за овој настан. Ви благодариме што сакавте да ги споделите вашите моменти!</p>
    </section>
  );
}

/**
 * The guests' QR page body: photos and videos for the shared album (C1, 0151),
 * and the guest's own uploads from this device, which stay removable even
 * when the package no longer takes new ones. Greetings are sent from the
 * invitation, after the RSVP.
 */
export function GuestAlbum({ token, features = ALL_FEATURES }: { token: string; features?: GuestAlbumFeatures }) {
  const mine = useOwnUploads(token);
  return (
    <div className="ga-stack">
      {features.photos ? (
        <MediaUpload token={token} videoSeconds={features.videoSeconds} onUploaded={() => void mine.reload()} />
      ) : (
        <PhotosUnavailable />
      )}
      <OwnUploads
        items={mine.items}
        hasMore={mine.hasMore}
        loadingMore={mine.loadingMore}
        error={mine.error}
        onDelete={(item) => void mine.remove(item)}
        onLoadMore={() => void mine.loadMore()}
      />
      {features.photos || mine.items.length > 0 ? (
        <p className="ga-fineprint">
          Кога ќе прикачите нешто, овој уред се памети со колаче, а прикаченото се поврзува со него - за да ги видите и избришете вашите прикачени.
        </p>
      ) : null}
    </div>
  );
}
