"use client";

import { useEffect, useRef, useState } from "react";
import { Cormorant_Garamond } from "next/font/google";
import type { AgendaItem } from "@/lib/couple/agenda";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { confirmDelete } from "@/components/shared/ConfirmDelete";
import { formatMkDate } from "@/lib/date";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { Icon } from "@/components/venue/shell/Icon";
import { useCanDelete, useReadOnly } from "@/components/shared/ReadOnlyContext";
import { AddPanel } from "@/components/shared/AddPanel";
import { TimeInput } from "@/components/shared/TimeInput";
import { AgendaPlaceFields } from "@/components/couple/AgendaPlaceFields";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { OptionalBadge } from "@/components/couple/steps/OptionalBadge";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import type { StepFlowItem } from "@/lib/couple/step-flow";
import "@/components/couple/steps/steps.css";
import {
  NO_PLACE,
  type AgendaPlace,
  type VenueInfo,
} from "@/lib/couple/agenda-place";
import { mapsHref } from "@/lib/couple/invitation-program";
import { DOT } from "@/lib/dot";
import "@/components/couple/InvitationCard.css";
import "./AgendaClient.css";
import { FilePicker } from "@/components/shared/FilePicker";

const cormorant = Cormorant_Garamond({
  subsets: ["latin", "cyrillic"],
  weight: "400",
});

const placeOf = (item: AgendaItem): AgendaPlace => ({
  location: item.location ?? "",
  address: item.address ?? "",
  mapUrl: item.map_url ?? "",
});
const placeBody = (place: AgendaPlace) => ({
  location: place.location || null,
  address: place.address || null,
  map_url: place.mapUrl || null,
});
type Audience = "restaurant" | "all_day";
const AUDIENCE_LABEL: Record<Audience, string> = { restaurant: "Само ресторан", all_day: "Целодневна" };
const AUDIENCE_HINT = "Гостите што доаѓаат само на ресторанот ги гледаат само ставките „Само ресторан“.";
const NO_LINKS_NOTE =
  "Изборот за кого е ставката (само ресторан / целодневна) работи само со лични линкови за поканата, кои не се во вашиот пакет.";
const AUTOSAVE_DELAY_MS = 800;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

type Draft = { time: string; title: string; place: AgendaPlace; notes: string; audience: Audience };
const EMPTY_DRAFT: Draft = { time: "", title: "", place: NO_PLACE, notes: "", audience: "restaurant" };
const draftOf = (item: AgendaItem): Draft => ({
  time: item.time?.slice(0, 5) ?? "",
  title: item.title,
  place: placeOf(item),
  notes: item.notes ?? "",
  audience: item.audience ?? "restaurant",
});
type SaveStatus = "idle" | "saving" | "saved" | "error" | "conflict" | "needTitle";

/** Client-side check before a photo goes anywhere (the server checks the real file again). */
function photoProblem(file: File): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return "Фотографијата мора да е JPG, PNG или WebP.";
  if (file.size > MAX_PHOTO_BYTES) return "Фотографијата е преголема (до 15 MB).";
  return null;
}

/** Signed upload straight to Storage, then the server checks and attaches it. Returns the item's new photo_path. */
async function uploadAgendaPhoto(id: string, file: File): Promise<string | null> {
  const upload = await jsonOrThrow(await fetch(`/api/couple/agenda/${id}/photo`, { method: "POST" }));
  const { error } = await createBrowserSupabaseClient()
    .storage.from(upload.bucket ?? "event-media-uploads")
    .uploadToSignedUrl(upload.path, upload.token, file, { contentType: file.type || "application/octet-stream" });
  if (error) throw new Error("Датотеката не е поддржана слика или е преголема (до 15 MB).");
  const result = await jsonOrThrow(
    await fetch(`/api/couple/agenda/${id}/photo/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: upload.path }),
    }),
  );
  return result.photo_path ?? null;
}

/** An item in one line ("18:00 · Прв танц · Сала · белешка"), for the new version shown after a stale save. */
const itemSummary = (item: AgendaItem) =>
  [
    item.time ? item.time.slice(0, 5) : null,
    item.title,
    AUDIENCE_LABEL[item.audience ?? "restaurant"],
    [item.location, item.address].filter(Boolean).join(", "),
    item.notes,
  ]
    .filter(Boolean)
    .join(DOT);

export function AgendaClient({
  initialItems,
  coupleNames,
  eventDate,
  venue,
  flow,
  personalLinks = true,
}: {
  initialItems: AgendaItem[];
  coupleNames: string;
  eventDate: string;
  venue: VenueInfo;
  /** The step flow (lib/couple/step-flow.ts); without it the guided bar is left out. */
  flow?: StepFlowItem[];
  /** The package includes personal invite links: only then the audience choice does anything. */
  personalLinks?: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  const [time, setTime] = useState("");
  const [title, setTitle] = useState("");
  const [place, setPlace] = useState<AgendaPlace>(NO_PLACE);
  const [placeKey, setPlaceKey] = useState(0);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const readOnly = useReadOnly();
  const canDelete = useCanDelete();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [newAudience, setNewAudience] = useState<Audience>("restaurant");
  const [newPhoto, setNewPhoto] = useState<File | null>(null);
  const [newPhotoKey, setNewPhotoKey] = useState(0);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [isMoving, setIsMoving] = useState(false);
  // The real state of the last change, shown in the status line.
  const [draftState, setDraftState] = useState<SaveStatus>("idle");
  // The same for add / move / delete / photo-on-add (they are not the autosave draft).
  const [opState, setOpState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [editError, setEditError] = useState<string | null>(null);
  const [placeEditKey, setPlaceEditKey] = useState(0);
  const inflightRef = useRef(0);
  // Group D decision 3: after a save refused as stale, the item as someone else
  // left it. Autosave for it stays stopped until the person chooses.
  const [staleItem, setStaleItem] = useState<AgendaItem | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Autosave bookkeeping (refs: read after awaits, never stale).
  const editingIdRef = useRef<string | null>(null);
  const draftRef = useRef<Draft>(EMPTY_DRAFT);
  const versionRef = useRef<string | undefined>(undefined);
  const dirtyRef = useRef(false);
  const heldRef = useRef<AgendaItem | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Saves go out one at a time: each needs the version the one before it came back with.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  function clearTimer() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }

  /** One save of the current draft, if something is waiting. False when nothing could be saved (the draft stays in the form). */
  async function sendOnce(id: string): Promise<boolean> {
    if (editingIdRef.current !== id || readOnlyRef.current) return true;
    if (heldRef.current) return false;
    if (!dirtyRef.current) return true;
    const d = draftRef.current;
    if (!d.title.trim()) {
      setDraftState("needTitle");
      return false;
    }
    dirtyRef.current = false;
    setDraftState("saving");
    setEditError(null);
    inflightRef.current += 1;
    try {
      const updated: AgendaItem = await jsonOrThrow(
        await fetch(`/api/couple/agenda/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            time: d.time || null,
            title: d.title,
            ...placeBody(d.place),
            notes: d.notes || null,
            audience: d.audience,
            ...(versionRef.current ? { updated_at: versionRef.current } : {}),
          }),
        }),
      );
      versionRef.current = updated.updated_at;
      setItems((prev) => prev.map((i) => (i.id === id ? updated : i)));
      // Typed again while this was on its way: that change has its own save coming.
      if (!dirtyRef.current) setDraftState("saved");
      return !dirtyRef.current;
    } catch (err) {
      dirtyRef.current = true;
      clearTimer();
      if (err instanceof StaleSaveError) {
        const current = err.current as AgendaItem;
        heldRef.current = current;
        setStaleItem(current);
        setItems((prev) => prev.map((i) => (i.id === id ? current : i)));
        setDraftState("conflict");
        return false;
      }
      setDraftState("error");
      setEditError(err instanceof Error ? err.message : "Не успеа ажурирањето на ставката.");
      return false;
    } finally {
      inflightRef.current -= 1;
    }
  }

  /** Saves now instead of waiting for the delay; after the saves already on their way. */
  function flush(): Promise<boolean> {
    clearTimer();
    const id = editingIdRef.current;
    if (!id) return Promise.resolve(true);
    const run = queueRef.current.then(() => sendOnce(id));
    queueRef.current = run.catch(() => undefined);
    return run;
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;

  // A change still waiting for its delay is sent when the screen is left.
  useEffect(() => {
    return () => {
      clearTimer();
      if (editingIdRef.current && dirtyRef.current) void flushRef.current();
    };
  }, []);

  // Leaving the page or hiding the tab: a change still waiting is sent with keepalive (best effort).
  useEffect(() => {
    function sendBeacon() {
      const id = editingIdRef.current;
      const d = draftRef.current;
      if (!id || !dirtyRef.current || heldRef.current || readOnlyRef.current || inflightRef.current > 0 || !d.title.trim()) return;
      clearTimer();
      dirtyRef.current = false;
      void fetch(`/api/couple/agenda/${id}`, {
        method: "PATCH",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          time: d.time || null,
          title: d.title,
          ...placeBody(d.place),
          notes: d.notes || null,
          audience: d.audience,
          ...(versionRef.current ? { updated_at: versionRef.current } : {}),
        }),
      }).catch(() => undefined);
    }
    const onHide = () => {
      if (document.visibilityState === "hidden") sendBeacon();
    };
    window.addEventListener("pagehide", sendBeacon);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", sendBeacon);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  function edit(patch: Partial<Draft>) {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    if (readOnlyRef.current) return;
    dirtyRef.current = true;
    if (heldRef.current) return; // the other version is showing; nothing goes out until the person chooses
    clearTimer();
    if (!next.title.trim()) {
      setDraftState("needTitle");
      return;
    }
    setDraftState("saving");
    timerRef.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    setOpState("saving");
    try {
      const created = await jsonOrThrow(
        await fetch("/api/couple/agenda", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            time: time || null,
            title,
            ...placeBody(place),
            notes: notes || null,
            audience: newAudience,
          }),
        }),
      );
      // Same place the server gave it: in front of the first item that starts later.
      setItems((prev) => {
        const at = created.time
          ? prev.findIndex(
              (i) =>
                i.time !== null &&
                i.time.slice(0, 5) > created.time.slice(0, 5),
            )
          : -1;
        return at === -1
          ? [...prev, created]
          : [...prev.slice(0, at), created, ...prev.slice(at)];
      });
      setTime("");
      setTitle("");
      setPlace(NO_PLACE);
      setPlaceKey((k) => k + 1);
      setNotes("");
      setNewAudience("restaurant");
      const photo = newPhoto;
      setNewPhoto(null);
      setNewPhotoKey((k) => k + 1);
      setOpState("saved");
      // The photo goes up after the item exists; if it fails, the item stays.
      if (photo) {
        setOpState("saving");
        try {
          const photoPath = await uploadAgendaPhoto(created.id, photo);
          setItems((prev) => prev.map((i) => (i.id === created.id ? { ...i, photo_path: photoPath } : i)));
          setOpState("saved");
        } catch (photoErr) {
          setOpState("error");
          setError(
            `Ставката е додадена, но фотографијата не се прикачи: ${photoErr instanceof Error ? photoErr.message : "обидете се повторно преку „Измени“."}`,
          );
        }
      }
    } catch (err) {
      setOpState("error");
      setError(
        err instanceof Error ? err.message : "Не успеа додавањето на ставката.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirmDelete(items.find((i) => i.id === id)?.title, "ставката")) return;
    setError(null);
    if (editingIdRef.current === id) {
      clearTimer();
      dirtyRef.current = false;
      heldRef.current = null;
      editingIdRef.current = null;
      setEditingId(null);
      setStaleItem(null);
      setDraftState("idle");
      setEditError(null);
    }
    setOpState("saving");
    try {
      await queueRef.current; // a save on its way finishes first
      await jsonOrThrow(
        await fetch(`/api/couple/agenda/${id}`, { method: "DELETE" }),
      );
      setItems((prev) => prev.filter((i) => i.id !== id));
      setOpState("saved");
    } catch (err) {
      setOpState("error");
      setError(
        err instanceof Error ? err.message : "Не успеа бришењето на ставката.",
      );
    }
  }

  async function handleMove(id: string, direction: "up" | "down") {
    if (isMoving) return;
    setError(null);
    const idx = items.findIndex((i) => i.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (idx === -1 || swapIdx < 0 || swapIdx >= items.length) return;
    // Move it on screen straight away; the server's order replaces it after.
    const swapped = (list: AgendaItem[], dir: "up" | "down") => {
      const at = list.findIndex((i) => i.id === id);
      const to = dir === "up" ? at - 1 : at + 1;
      if (at === -1 || to < 0 || to >= list.length) return list;
      const copy = [...list];
      [copy[at], copy[to]] = [copy[to], copy[at]];
      return copy;
    };
    setItems((prev) => swapped(prev, direction));
    setIsMoving(true);
    setOpState("saving");
    try {
      const updated = await jsonOrThrow(
        await fetch(`/api/couple/agenda/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "move", direction }),
        }),
      );
      // The server's order, but each item keeps what this screen already has (a save may have landed meanwhile).
      setItems((prev) => {
        const byId = new Map(prev.map((i) => [i.id, i]));
        const ordered = (updated as AgendaItem[]).map((u) => {
          const local = byId.get(u.id);
          return local ? { ...local, sort_order: u.sort_order } : u;
        });
        return ordered;
      });
      setOpState("saved");
    } catch (err) {
      setOpState("error");
      setItems((prev) => swapped(prev, direction === "up" ? "down" : "up"));
      setError(err instanceof Error ? err.message : "Не успеа преуредувањето.");
    } finally {
      setIsMoving(false);
    }
  }

  async function startEdit(item: AgendaItem) {
    if (editingIdRef.current && editingIdRef.current !== item.id) {
      if (!(await finishEdit())) return; // the open one could not be saved: it stays open
    }
    setEditError(null);
    setPhotoError(null);
    setPlaceEditKey((k) => k + 1);
    clearTimer();
    const d = draftOf(item);
    draftRef.current = d;
    setDraft(d);
    editingIdRef.current = item.id;
    setEditingId(item.id);
    versionRef.current = item.updated_at;
    dirtyRef.current = false;
    heldRef.current = null;
    setStaleItem(null);
    setDraftState("idle");
  }

  /** "Готово": whatever is waiting is saved first; if it cannot be, the form stays open. */
  async function finishEdit(): Promise<boolean> {
    if (!(await flush())) return false;
    editingIdRef.current = null;
    setEditingId(null);
    setStaleItem(null);
    return true;
  }

  /** "Задржи го моето": the typed text is saved on top of the new version. */
  async function keepMine() {
    if (!staleItem) return;
    versionRef.current = staleItem.updated_at;
    heldRef.current = null;
    dirtyRef.current = true;
    setStaleItem(null);
    await flush();
  }

  /** "Земи ја нивната": the typed changes are dropped, the form shows the new version. */
  function takeTheirs() {
    if (!staleItem) return;
    clearTimer();
    const d = draftOf(staleItem);
    draftRef.current = d;
    setDraft(d);
    versionRef.current = staleItem.updated_at;
    heldRef.current = null;
    dirtyRef.current = false;
    setStaleItem(null);
    setEditError(null);
    setPlaceEditKey((k) => k + 1);
    setDraftState("idle");
  }

  /** "Откажи": back to the last saved version; typed changes are dropped, nothing more is sent. */
  function cancelEdit() {
    clearTimer();
    dirtyRef.current = false;
    heldRef.current = null;
    editingIdRef.current = null;
    setEditingId(null);
    setStaleItem(null);
    setEditError(null);
    setPhotoError(null);
    setDraftState("idle");
  }

  async function handlePhotoPick(id: string, file: File | undefined) {
    if (!file) return;
    const problem = photoProblem(file);
    if (problem) {
      setPhotoError(problem);
      return;
    }
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      const photoPath = await uploadAgendaPhoto(id, file);
      setItems((prev) => prev.map((i) => (i.id === id ? { ...i, photo_path: photoPath } : i)));
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Не успеа прикачувањето на фотографијата.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handlePhotoRemove(id: string) {
    setPhotoError(null);
    setPhotoBusy(true);
    try {
      await jsonOrThrow(await fetch(`/api/couple/agenda/${id}/photo`, { method: "DELETE" }));
      setItems((prev) => prev.map((i) => (i.id === id ? { ...i, photo_path: null } : i)));
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Не успеа отстранувањето на фотографијата.");
    } finally {
      setPhotoBusy(false);
    }
  }

  // What the status line says: a draft that is stuck wins over a later "saved" from add/move/delete.
  const draftStuck = draftState === "error" || draftState === "conflict" || draftState === "needTitle";
  const shown: SaveStatus = draftStuck
    ? draftState
    : draftState === "saving" || opState === "saving"
      ? "saving"
      : opState === "error"
        ? "error"
        : draftState === "saved" || opState === "saved"
          ? "saved"
          : "idle";

  return (
    <div className="cs-page ag">
      <CoupleHeader
        title="Агенда"
        subtitle="Вашиот ден, испланиран"
      />
      {flow ? <StepIntro n={1} /> : null}
      {readOnly ? null : (
        <p className="st-save" role="status" aria-live="polite">
          <b>Сите промени се зачувуваат.</b>{" "}
          {shown === "saving"
            ? "Се зачувува…"
            : shown === "saved"
              ? "Зачувано"
              : shown === "error"
                ? "Не е зачувано - обидете се повторно"
                : shown === "needTitle"
                  ? "Внесете наслов за да се зачува"
                  : shown === "conflict"
                    ? "Не е зачувано - некој друг ја измени ставката"
                    : ""}
          {draftState === "error" && shown === "error" ? (
            <>
              {" "}
              <button type="button" className="agenda-link" onClick={() => void flush()}>
                Обиди се повторно
              </button>
            </>
          ) : null}
        </p>
      )}
      <div className="cp-split">
        <AddPanel title="Додај точка" defaultOpen={true}>
          <form
            onSubmit={handleAdd}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              <label className="lab-s" htmlFor="agenda-time">
                Време
              </label>
              <TimeInput
                id="agenda-time"
                className="fld"
                value={time}
                onChange={setTime}
              />
            </div>
            <div>
              <label className="lab-s" htmlFor="agenda-title">
                Наслов
              </label>
              <input
                id="agenda-title"
                className="fld"
                placeholder="пр. Прв танц"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <AgendaPlaceFields
              key={placeKey}
              idPrefix="agenda"
              venue={venue}
              value={place}
              onChange={setPlace}
            />
            <div>
              <label className="lab-s" htmlFor="agenda-notes">
                Белешки <OptionalBadge />
              </label>
              <input
                id="agenda-notes"
                aria-label="Белешки (опционално)"
                className="fld"
                placeholder="Детали..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            {personalLinks ? (
            <div>
              <label className="lab-s" htmlFor="agenda-audience">
                Публика
              </label>
              <select
                id="agenda-audience"
                className="fld"
                value={newAudience}
                onChange={(e) => setNewAudience(e.target.value as Audience)}
              >
                <option value="restaurant">{AUDIENCE_LABEL.restaurant}</option>
                <option value="all_day">{AUDIENCE_LABEL.all_day}</option>
              </select>
              <p className="agenda-hint">{AUDIENCE_HINT}</p>
            </div>
            ) : (
              <p className="agenda-hint">{NO_LINKS_NOTE}</p>
            )}
            <div>
              <label className="lab-s" htmlFor="agenda-photo">
                Фотографија <OptionalBadge />
              </label>
              <FilePicker
                key={newPhotoKey}
                id="agenda-photo"
                aria-label="Фотографија (опционално)"
                buttonLabel="Избери фотографија"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  const problem = file ? photoProblem(file) : null;
                  setError(problem);
                  setNewPhoto(problem ? null : file);
                  if (problem) setNewPhotoKey((k) => k + 1);
                }}
              />
            </div>
            {error ? (
              <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={isSubmitting}
              className="btn btn-gold"
              style={{ alignSelf: "flex-start" }}
            >
              {isSubmitting ? "Се додава..." : "Додади"}
            </button>
            </fieldset>
          </form>
        </AddPanel>

        <div className="panel couple-card invite-card agenda-card">
          <div className="invite-frame">
            <h2 className={`invite-title ${cormorant.className}`}>Програма</h2>
            <p className="invite-sub">
              {coupleNames} · {formatMkDate(eventDate)}
            </p>
            <div className="invite-divider">
              <span className="invite-diamond" />
            </div>

            {items.length === 0 ? (
              <p className="agenda-empty">Сè уште нема испланирано ништо.</p>
            ) : null}

            {items.map((item, idx) =>
              editingId === item.id ? (
                <div key={item.id} className="agenda-edit-row">
                  <div>
                    <span className="lab-s">Време</span>
                    <TimeInput
                      className="fld"
                      value={draft.time}
                      onChange={(v) => edit({ time: v })}
                      aria-label="Измени време"
                    />
                  </div>
                  <div>
                    <span className="lab-s">Наслов</span>
                    <input
                      className="fld"
                      value={draft.title}
                      onChange={(e) => edit({ title: e.target.value })}
                      required
                      aria-label="Измени наслов"
                    />
                  </div>
                  <AgendaPlaceFields
                    key={placeEditKey}
                    idPrefix={`agenda-edit-${item.id}`}
                    venue={venue}
                    value={draft.place}
                    onChange={(p) => edit({ place: p })}
                  />
                  <div>
                    <span className="lab-s">
                      Белешки <OptionalBadge />
                    </span>
                    <input
                      className="fld"
                      placeholder="Детали..."
                      value={draft.notes}
                      onChange={(e) => edit({ notes: e.target.value })}
                      aria-label="Измени белешки"
                    />
                  </div>
                  {personalLinks ? (
                  <div>
                    <label className="lab-s" htmlFor={`agenda-edit-audience-${item.id}`}>
                      Публика
                    </label>
                    <select
                      id={`agenda-edit-audience-${item.id}`}
                      aria-label="Измени публика"
                      className="fld"
                      value={draft.audience}
                      onChange={(e) => edit({ audience: e.target.value as Audience })}
                    >
                      <option value="restaurant">{AUDIENCE_LABEL.restaurant}</option>
                      <option value="all_day">{AUDIENCE_LABEL.all_day}</option>
                    </select>
                    <p className="agenda-hint">{AUDIENCE_HINT}</p>
                  </div>
                  ) : (
                    <p className="agenda-hint">{NO_LINKS_NOTE}</p>
                  )}
                  <div className="agenda-photo">
                    <label className="lab-s" htmlFor={`agenda-edit-photo-${item.id}`}>
                      Фотографија <OptionalBadge />
                    </label>
                    {item.photo_path ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        className="agenda-photo-img"
                        src={`/api/couple/agenda/${item.id}/photo?v=${encodeURIComponent(item.photo_path)}`}
                        alt="Фотографија на ставката"
                      />
                    ) : null}
                    <FilePicker
                      id={`agenda-edit-photo-${item.id}`}
                      aria-label="Измени фотографија"
                      buttonLabel={item.photo_path ? "Смени фотографија" : "Избери фотографија"}
                      showName={false}
                      accept="image/jpeg,image/png,image/webp"
                      disabled={photoBusy || readOnly}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        void handlePhotoPick(item.id, file);
                      }}
                    />
                    {item.photo_path ? (
                      <button
                        type="button"
                        className="agenda-link agenda-link-danger"
                        disabled={photoBusy || readOnly}
                        onClick={() => void handlePhotoRemove(item.id)}
                      >
                        Отстрани фотографија
                      </button>
                    ) : null}
                    {photoBusy ? <p className="agenda-hint" role="status">Се прикачува…</p> : null}
                    {photoError ? (
                      <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
                        {photoError}
                      </p>
                    ) : null}
                  </div>
                  {!staleItem && (draftState === "needTitle" || draftState === "error") ? (
                    <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>
                      {draftState === "needTitle" ? "Внесете наслов за да се зачува." : (editError ?? "Не е зачувано.")}{" "}
                      Поправете го, или притиснете „Откажи“ за да се вратите на последното зачувано.
                    </p>
                  ) : null}
                  {staleItem && staleItem.id === item.id ? (
                    <div role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)" }}>
                      <p style={{ margin: "0 0 8px" }}>
                        Некој друг го измени ова во меѓувреме. Сега е: <b>{itemSummary(staleItem)}</b>. Вашите измени
                        не се зачувани и ништо не е препишано.
                      </p>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button type="button" onClick={() => void keepMine()} className="btn btn-gold">
                          Задржи го моето
                        </button>
                        <button type="button" onClick={takeTheirs} className="btn btn-ghost">
                          Земи ја нивната
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <div className="agenda-edit-do">
                    <button
                      type="button"
                      onClick={() => void finishEdit()}
                      className="btn btn-gold"
                    >
                      Готово
                    </button>
                    <button type="button" onClick={cancelEdit} className="btn btn-ghost">
                      Откажи
                    </button>
                  </div>
                </div>
              ) : (
                <div key={item.id} className="agenda-row">
                  <span className={`agenda-time ${cormorant.className}`}>
                    {item.time ? item.time.slice(0, 5) : "-"}
                  </span>
                  <span className="agenda-dot" />
                  <div className="agenda-content">
                    <p className="agenda-title">
                      {item.title}
                      <span className={`agenda-aud${item.audience === "all_day" ? " is-all" : ""}`}>
                        {AUDIENCE_LABEL[item.audience ?? "restaurant"]}
                      </span>
                    </p>
                    {item.location || item.address ? (
                      <p className="agenda-location">
                        <Icon name="pin" size="sm" />
                        <span>
                          {[item.location, item.address]
                            .filter(Boolean)
                            .join(DOT)}
                          {mapsHref({
                            address: item.address,
                            map_url: item.map_url,
                          }) ? (
                            <>
                              {" "}
                              <a
                                href={mapsHref({
                                  address: item.address,
                                  map_url: item.map_url,
                                })!}
                                target="_blank"
                                rel="noreferrer"
                                className="agenda-map-link"
                              >
                                Мапа
                              </a>
                            </>
                          ) : null}
                        </span>
                      </p>
                    ) : null}
                    {item.notes ? (
                      <p className="agenda-notes">{item.notes}</p>
                    ) : null}
                  </div>
                  {canDelete ? (
                  <div className="agenda-actions">
                    {readOnly ? null : (
                    <>
                    <button
                      type="button"
                      onClick={() => handleMove(item.id, "up")}
                      disabled={idx === 0 || isMoving}
                      aria-label="Помести нагоре"
                      className="agenda-icon-btn"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMove(item.id, "down")}
                      disabled={idx === items.length - 1 || isMoving}
                      aria-label="Помести надолу"
                      className="agenda-icon-btn"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => void startEdit(item)}
                      className="agenda-link"
                    >
                      Измени
                    </button>
                    </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="agenda-link agenda-link-danger"
                    >
                      Избриши
                    </button>
                  </div>
                  ) : null}
                </div>
              ),
            )}
          </div>
        </div>
      </div>
      {flow ? <StepBar n={1} flow={flow} agendaCount={items.length} /> : null}
    </div>
  );
}
