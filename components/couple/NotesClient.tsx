"use client";

import { useEffect, useRef, useState } from "react";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { confirmDelete } from "@/components/shared/ConfirmDelete";
import type { Note } from "@/lib/couple/notes";
import {
  deriveNoteDisplay,
  formatRelativeDay,
  formatSavedAt,
} from "@/lib/couple/note-display";
import { Icon } from "@/components/venue/shell/Icon";
import { SprigIcon } from "@/components/seating/couple-icons";
import "@/components/seating/couple-seating.css";
import "./NotesClient.css";

type SaveState = "idle" | "pending" | "saving" | "saved" | "error" | "conflict";

const AUTOSAVE_DELAY_MS = 900;
/** What a save answers when it was not sent: the other person's version is showing and nothing goes out over it. */
const HELD = Symbol("held");

// Text that could not be saved before the page was left (the note had been
// changed by someone else): kept on this device, by note, and offered back
// the next time that note is opened.
type Unsent = { title: string; content: string };
const unsentKey = (noteId: string) => `note-unsent:${noteId}`;
function readUnsent(noteId: string): Unsent | null {
  try {
    const raw = localStorage.getItem(unsentKey(noteId));
    const parsed = raw ? (JSON.parse(raw) as Partial<Unsent>) : null;
    return parsed && typeof parsed.title === "string" && typeof parsed.content === "string" ? { title: parsed.title, content: parsed.content } : null;
  } catch {
    return null;
  }
}
function keepUnsent(noteId: string, unsent: Unsent) {
  try {
    localStorage.setItem(unsentKey(noteId), JSON.stringify(unsent));
  } catch {
    // private mode or full storage: nothing to keep it in
  }
}
function dropUnsent(noteId: string) {
  try {
    localStorage.removeItem(unsentKey(noteId));
  } catch {
    // nothing was kept
  }
}

async function createNoteApi(title: string, content: string): Promise<Note> {
  return jsonOrThrow(
    await fetch("/api/couple/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim() || null, content }),
    }),
  );
}
/** `loadedAt` is the note's `updated_at` as this screen last saw it: a save over a newer version is refused (409). */
async function updateNoteApi(id: string, title: string, content: string, loadedAt?: string): Promise<Note> {
  return jsonOrThrow(
    await fetch(`/api/couple/notes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim() || null, content, ...(loadedAt ? { updated_at: loadedAt } : {}) }),
    }),
  );
}
/** A note someone changed since this screen loaded it is refused (409), like a save. */
async function deleteNoteApi(id: string, loadedAt?: string): Promise<void> {
  await jsonOrThrow(
    await fetch(`/api/couple/notes/${id}${loadedAt ? `?updated_at=${encodeURIComponent(loadedAt)}` : ""}`, { method: "DELETE" }),
  );
}

function isBlank(title: string, content: string): boolean {
  return title.trim() === "" && content.trim() === "";
}

function matchesSearch(note: Note, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const display = deriveNoteDisplay(note.title, note.content);
  return (
    display.title.toLowerCase().includes(q) ||
    note.content.toLowerCase().includes(q)
  );
}

export function NotesClient({
  coupleNames,
  initialNotes,
}: {
  coupleNames: string;
  initialNotes: Note[];
}) {
  const readOnly = useReadOnly();
  const [notes, setNotes] = useState(initialNotes);
  const [search, setSearch] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  // Group D decision 3: the note as someone else saved it while this editor
  // had it open. It is shown above the editor, the person's own text stays
  // in the editor, and nothing more is saved until they choose.
  const [conflict, setConflict] = useState<Note | null>(null);
  // The same, as of right now: a save queued or timed before the conflict
  // arrived checks it when its turn comes, and stays unsent.
  const conflictRef = useRef<Note | null>(null);
  // Text left unsent on an earlier visit to the note that is open (see `Unsent`).
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  // Phones show either the list or the editor (wider screens show both).
  // The editor is a fold-out card like "+ Додај задача": open from the start
  // only while there is nothing to list.
  const [editorOpen, setEditorOpen] = useState(initialNotes.length === 0);
  const editorRef = useRef<HTMLElement | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped whenever the active draft's identity changes (reset or switching
  // to a different note). A scheduled autosave captures the generation at
  // schedule time and, on completion, only applies setDraftId if it's still
  // current — otherwise clicking Save/selecting another note in the narrow
  // window while a debounced autosave is in flight could let that stale
  // completion overwrite whichever new draft the user has since moved to.
  const generationRef = useRef(0);
  // Each note's `updated_at` as this screen last saw it — what a save sends,
  // so the server can refuse one made over somebody else's newer version.
  // (A Map kept for the component's life and changed in place, never replaced.)
  const [versions] = useState(() => new Map(initialNotes.map((n) => [n.id, n.updated_at])));
  // Saves go out one at a time: each one needs the version (and, for a new
  // note, the id) the one before it came back with.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  // The save state and draft id as of right now, for code that runs after an
  // await (state read there would be the value from an older render).
  const saveStateRef = useRef<SaveState>("idle");

  // Mirrors draft state for the unmount-flush effect, which must read the
  // latest values from refs rather than depend on them directly — an effect
  // keyed on those values would re-run its cleanup on every keystroke, not
  // just on unmount (a bug caught in the single-note version of this file).
  const draftIdRef = useRef(draftId);
  const draftTitleRef = useRef(draftTitle);
  const draftContentRef = useRef(draftContent);
  useEffect(() => {
    draftIdRef.current = draftId;
    draftTitleRef.current = draftTitle;
    draftContentRef.current = draftContent;
  }, [draftId, draftTitle, draftContent]);

  function setSave(next: SaveState) {
    saveStateRef.current = next;
    setSaveState(next);
  }
  function setActiveId(id: string | null) {
    draftIdRef.current = id;
    setDraftId(id);
  }
  function showConflict(note: Note | null) {
    conflictRef.current = note;
    setConflict(note);
  }

  /**
   * Create/update the given note state, syncing it into `notes`. A saved note
   * that was emptied stays, as an empty note: only "Избриши" (which asks
   * first) deletes. A new note is not created until it has some text.
   */
  async function persist(id: string | null, title: string, content: string): Promise<Note | null> {
    if (id) {
      const updated = await updateNoteApi(id, title, content, versions.get(id));
      versions.set(id, updated.updated_at);
      setNotes((prev) => [updated, ...prev.filter((n) => n.id !== id)]);
      return updated;
    }
    if (isBlank(title, content)) return null;
    const created = await createNoteApi(title, content);
    versions.set(created.id, created.updated_at);
    setNotes((prev) => [created, ...prev]);
    return created;
  }

  /**
   * One save, after the ones already on their way. A note the save before
   * this one created is updated, not created a second time. While the other
   * person's version is showing nothing is sent (HELD) — a save that was
   * queued or timed before the 409 arrived would otherwise go out with the
   * fresh version and overwrite their text. Only `overwrite` (the person
   * chose to save their own text) goes through.
   */
  function enqueueSave(id: string | null, title: string, content: string, generation: number, overwrite = false): Promise<Note | null | typeof HELD> {
    const run = queueRef.current.then(async () => {
      const current = generationRef.current === generation;
      if (current && conflictRef.current && !overwrite) return HELD;
      try {
        const result = await persist(id ?? (current ? draftIdRef.current : null), title, content);
        if (generationRef.current === generation) setActiveId(result ? result.id : null);
        return result;
      } catch (err) {
        // Marked here, inside the queue, so the save right behind this one already sees it.
        if (err instanceof StaleSaveError && generationRef.current === generation) conflictRef.current = err.current as Note;
        throw err;
      }
    });
    queueRef.current = run.catch(() => undefined);
    return run;
  }

  /** A failed save: a stale one shows the other person's version, anything else its message. The draft is never touched. */
  function handleSaveError(err: unknown, generation: number) {
    if (err instanceof StaleSaveError) {
      const current = err.current as Note;
      versions.set(current.id, current.updated_at);
      setNotes((prev) => prev.map((n) => (n.id === current.id ? current : n)));
      if (generationRef.current !== generation) return;
      // An autosave still waiting for its delay would save over their version.
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      showConflict(current);
      setError(null);
      setSave("conflict");
      return;
    }
    if (generationRef.current !== generation) return;
    setError(err instanceof Error ? err.message : "Не успеа зачувувањето на белешката.");
    setSave("error");
  }

  function resetDraft() {
    generationRef.current += 1;
    setActiveId(null);
    setDraftTitle("");
    setDraftContent("");
    setLastSavedAt(null);
    setSave("idle");
    setError(null);
    showConflict(null);
    setUnsent(null);
  }

  function scheduleAutosave(
    nextId: string | null,
    title: string,
    content: string,
  ) {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    const generation = generationRef.current;
    timeoutRef.current = setTimeout(async () => {
      // The other person's version arrived while this was waiting: the choice is the person's now.
      if (generationRef.current === generation && conflictRef.current) return;
      setSave("saving");
      setError(null);
      try {
        const result = await enqueueSave(nextId, title, content, generation);
        if (result === HELD) return;
        if (generationRef.current !== generation) return; // superseded — don't touch the new draft
        setLastSavedAt(result?.updated_at ?? null);
        if (saveStateRef.current === "saving") setSave("saved");
      } catch (err) {
        handleSaveError(err, generation);
      }
    }, AUTOSAVE_DELAY_MS);
  }

  // While the other person's version is showing, typing only changes the
  // draft: nothing is saved until the person chooses (below).
  function handleTitleChange(value: string) {
    setDraftTitle(value);
    if (conflictRef.current) return;
    setSave("pending");
    scheduleAutosave(draftId, value, draftContent);
  }
  function handleContentChange(value: string) {
    setDraftContent(value);
    if (conflictRef.current) return;
    setSave("pending");
    scheduleAutosave(draftId, draftTitle, value);
  }

  /**
   * Persists the current draft right now instead of waiting on the debounce.
   * False when it is not saved (the draft stays in the editor): the save
   * failed, or the other person's version is showing — only `overwrite`
   * ("Зачувај го мојот текст") saves over that one.
   */
  async function flushDraft(overwrite = false): Promise<boolean> {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    await queueRef.current; // an autosave already on its way finishes first
    const state = saveStateRef.current;
    if (state === "conflict" && !overwrite) return false;
    if (state !== "pending" && state !== "error" && state !== "conflict") return true;
    const generation = generationRef.current;
    setSave("saving");
    setError(null);
    try {
      const result = await enqueueSave(draftIdRef.current, draftTitleRef.current, draftContentRef.current, generation, overwrite);
      if (result === HELD) return false;
      if (generationRef.current !== generation) return true;
      showConflict(null);
      setLastSavedAt(result?.updated_at ?? null);
      if (saveStateRef.current === "saving") setSave("saved");
      return true;
    } catch (err) {
      handleSaveError(err, generation);
      return false;
    }
  }

  /** "Земи ја новата верзија": the other person's version replaces the draft. */
  function takeTheirs() {
    if (!conflict) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setDraftTitle(conflict.title ?? "");
    setDraftContent(conflict.content);
    setLastSavedAt(conflict.updated_at);
    showConflict(null);
    setError(null);
    setSave("idle");
  }

  /** "Врати": the text left unsent last time goes back into the editor and is saved like anything typed. */
  function restoreUnsent() {
    if (!unsent || !draftId) return;
    dropUnsent(draftId);
    setUnsent(null);
    setDraftTitle(unsent.title);
    setDraftContent(unsent.content);
    setSave("pending");
    scheduleAutosave(draftId, unsent.title, unsent.content);
  }
  function discardUnsent() {
    if (draftId) dropUnsent(draftId);
    setUnsent(null);
  }

  function openEditor() {
    setEditorOpen(true);
    requestAnimationFrame(() =>
      editorRef.current?.scrollIntoView?.({
        block: "start",
        behavior: "smooth",
      }),
    );
  }

  /** The card's header: closing it saves whatever is pending first. */
  async function toggleEditor() {
    if (editorOpen) {
      // Like switching notes: a draft that could not be saved (or someone
      // else's newer version showing) keeps the editor open, text and all.
      if (!(await flushDraft())) return;
      setEditorOpen(false);
    } else {
      openEditor();
    }
  }

  // A draft that could not be saved stays where it is: starting a new note or
  // opening another one would throw the typed text away.
  async function handleSaveAndNew() {
    if (!(await flushDraft())) {
      openEditor();
      return;
    }
    resetDraft();
    openEditor();
  }

  async function handleDelete() {
    // Group D decision 2: ask first, like deleting a guest.
    if (!confirmDelete(isBlank(draftTitle, draftContent) ? null : deriveNoteDisplay(draftTitle, draftContent).title, "белешката")) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    await queueRef.current; // a save on its way may be the one creating this note
    const id = draftIdRef.current;
    if (id) {
      setError(null);
      try {
        await deleteNoteApi(id, versions.get(id));
        versions.delete(id);
        dropUnsent(id);
        setNotes((prev) => prev.filter((n) => n.id !== id));
      } catch (err) {
        if (err instanceof StaleSaveError) {
          // Nothing was deleted: their version shows above the editor, as after a refused save.
          handleSaveError(err, generationRef.current);
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : "Не успеа бришењето на белешката.",
        );
        return;
      }
    }
    const remaining = notes.length - (draftId ? 1 : 0);
    resetDraft();
    setEditorOpen(remaining === 0);
  }

  async function handleSelectNote(note: Note) {
    openEditor();
    if (note.id === draftId) return;
    if (!(await flushDraft())) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    generationRef.current += 1;
    setActiveId(note.id);
    setDraftTitle(note.title ?? "");
    setDraftContent(note.content);
    setLastSavedAt(note.updated_at);
    setSave("idle");
    setError(null);
    showConflict(null);
    // Text that could not be saved last time: offered back, unless the note already says the same.
    const kept = readUnsent(note.id);
    const same = kept !== null && kept.title.trim() === (note.title ?? "") && kept.content === note.content;
    if (same) dropUnsent(note.id);
    setUnsent(kept && !same ? kept : null);
  }

  // Flush a pending edit on unmount/navigation instead of losing up to
  // AUTOSAVE_DELAY_MS of typing to an abandoned debounce timer. Mount-once
  // effect (empty deps) so this genuinely only fires on unmount, reading the
  // latest draft from refs rather than a stale closure. An edit still waiting
  // to be saved (or whose save failed) is sent; a save already on its way
  // finishes by itself. Nothing is saved over the other person's version:
  // when that is what stands in the way — showing already, or the answer to
  // the save still on its way or to this last one — the text is kept on this
  // device and offered back when the note is next opened.
  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      const state = saveStateRef.current;
      const waiting = state === "pending" || state === "error";
      if (!waiting && state !== "saving" && state !== "conflict") return;
      const text = { title: draftTitleRef.current, content: draftContentRef.current };
      void queueRef.current
        .then(async () => {
          const theirs = conflictRef.current;
          if (theirs) {
            if (text.title.trim() !== (theirs.title ?? "") || text.content !== theirs.content) keepUnsent(theirs.id, text);
            return;
          }
          if (!waiting) return;
          const id = draftIdRef.current;
          try {
            if (id) await updateNoteApi(id, text.title, text.content, versions.get(id));
            else if (!isBlank(text.title, text.content)) await createNoteApi(text.title, text.content);
          } catch (err) {
            if (err instanceof StaleSaveError && id) keepUnsent(id, text);
          }
        })
        .catch(() => undefined);
    };
  }, [versions]);

  const statusLabel =
    saveState === "saving"
      ? "Се зачувува..."
      : saveState === "pending"
        ? "Незачувани промени"
        : saveState === "error"
          ? "Не успеа зачувувањето"
          : saveState === "conflict"
            ? "Не е зачувано"
          : lastSavedAt
            ? `Последно зачувано: ${formatSavedAt(lastSavedAt)}`
            : "";

  const canDelete = draftId !== null || !isBlank(draftTitle, draftContent);
  const filteredNotes = notes.filter((n) => matchesSearch(n, search));

  return (
    <div className="cs-page nt">
      <header className="cs-head">
        <SprigIcon className="cs-head-sprig" />
        <div className="cs-head-text">
          <p className="cs-eyebrow">{coupleNames}</p>
          <h2 className="cs-title">Белешки</h2>
          <p className="nt-sub">Запишете идеи, прашања и важни детали</p>
        </div>
      </header>

      <section className="cs-card nt-top">
        <SprigIcon className="nt-top-sprig" />
        <span className="nt-top-ic">
          <Icon name="note" size="md" />
        </span>
        <p className="nt-top-count">
          <b>{notes.length}</b>{" "}
          {notes.length === 1 ? "зачувана белешка" : "зачувани белешки"}
        </p>
        <label className="cs-search nt-top-search">
          <Icon name="search" size="sm" className="cs-search-ic" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Пребарај белешки..."
            aria-label="Пребарај белешки"
          />
        </label>
      </section>

      <div className="nt-grid">
        <section className="cs-card nt-list" aria-labelledby="nt-list-h">
          <div className="nt-card-head">
            <h2 id="nt-list-h" className="nt-card-title">
              Мои белешки
            </h2>
          </div>

          {filteredNotes.length === 0 ? (
            <p className="nt-empty">
              {notes.length === 0
                ? "Сè уште нема зачувани белешки."
                : "Нема белешки што одговараат на пребарувањето."}
            </p>
          ) : (
            <div className="nt-rows">
              {filteredNotes.map((note) => {
                const display = deriveNoteDisplay(note.title, note.content);
                const isActive = note.id === draftId;
                // An emptied note stays until it is deleted; the list says what it is.
                const empty = isBlank(note.title ?? "", note.content);
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => handleSelectNote(note)}
                    className={`nt-row${isActive ? " is-active" : ""}`}
                  >
                    <span className="nt-row-ic">
                      <Icon name="note" size="sm" />
                    </span>
                    <span className="nt-row-main">
                      <span className="nt-row-top">
                        <span className={`nt-row-title${empty ? " is-empty" : ""}`}>{empty ? "Празна белешка" : display.title}</span>
                        <span className="nt-row-date">Ажурирано {formatRelativeDay(note.updated_at)}</span>
                      </span>
                      {display.preview ? (
                        <span className="nt-row-preview">
                          {display.preview}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="cs-card nt-editor" ref={editorRef} hidden={readOnly && draftId === null}>
          <h2 className="nt-card-head nt-editor-head">
            <button
              type="button"
              className="nt-add-toggle"
              onClick={() => void toggleEditor()}
              aria-expanded={editorOpen}
            >
              <Icon name={draftId ? "edit" : "plus"} size="sm" />
              <span className="nt-card-title">
                {readOnly ? "Белешка" : draftId ? "Измени белешка" : "Нова белешка"}
              </span>
              <Icon name="down" size="sm" className="nt-caret" />
            </button>
          </h2>
          {editorOpen ? (
            <div className="nt-editor-body">
              {conflict ? (
                <div role="alert" className="nt-conflict">
                  <p className="nt-conflict-msg">
                    <b>Некој друг го измени ова во меѓувреме.</b> Вашиот текст
                    е подолу, ништо не е изгубено. Ова е новата верзија:
                  </p>
                  <div className="nt-conflict-theirs" aria-label="Нова верзија">
                    {conflict.title ? (
                      <p className="nt-conflict-title">{conflict.title}</p>
                    ) : null}
                    <p className="nt-conflict-text">{conflict.content}</p>
                  </div>
                  <div className="nt-conflict-actions">
                    <button type="button" className="cs-btn" onClick={takeTheirs}>
                      Земи ја новата верзија
                    </button>
                    <button
                      type="button"
                      className="cs-btn cs-btn-primary"
                      onClick={() => void flushDraft(true)}
                    >
                      Зачувај го мојот текст
                    </button>
                  </div>
                </div>
              ) : null}
              {unsent && !conflict && !readOnly ? (
                <div role="status" className="nt-unsent">
                  <p className="nt-unsent-msg">
                    Имате незачуван текст од претходно.
                  </p>
                  <div className="nt-conflict-actions">
                    <button type="button" className="cs-btn" onClick={discardUnsent}>
                      Отфрли
                    </button>
                    <button
                      type="button"
                      className="cs-btn cs-btn-primary"
                      onClick={restoreUnsent}
                    >
                      Врати
                    </button>
                  </div>
                </div>
              ) : null}
              <div className="nt-field">
                <label className="lab-s" htmlFor="note-title">
                  Наслов
                </label>
                <input
                  id="note-title"
                  className="fld"
                  value={draftTitle}
                  readOnly={readOnly}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  placeholder="Наслов на белешката"
                />
              </div>
              <div className="nt-field">
                <label className="lab-s" htmlFor="note-content">
                  Белешка
                </label>
                <textarea
                  id="note-content"
                  className="fld nt-textarea"
                  rows={10}
                  value={draftContent}
                  readOnly={readOnly}
                  onChange={(e) => handleContentChange(e.target.value)}
                  placeholder="Запишете било што..."
                />
              </div>

              <div className="nt-meta-row">
                <p
                  className={`nt-status${saveState === "error" ? " is-error" : ""}`}
                >
                  {statusLabel}
                </p>
                {saveState === "error" ? (
                  <button
                    type="button"
                    onClick={() => void flushDraft()}
                    className="cs-btn"
                    style={{ padding: "4px 12px" }}
                  >
                    Обиди се повторно
                  </button>
                ) : null}
              </div>
              {error ? <p className="cs-error">{error}</p> : null}

              {readOnly ? null : (
              <div className="nt-actions">
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={!canDelete}
                  className="cs-btn"
                >
                  <Icon name="trash" size="sm" />
                  Избриши
                </button>
                <div className="nt-actions-right">
                  <button
                    type="button"
                    onClick={handleSaveAndNew}
                    className="cs-btn"
                  >
                    Зачувај и нова
                  </button>
                  <button
                    type="button"
                    onClick={() => void flushDraft(conflict !== null)}
                    className="cs-btn cs-btn-primary"
                  >
                    Зачувај
                  </button>
                </div>
              </div>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
