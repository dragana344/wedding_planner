"use client";

import { OptionalBadge } from "@/components/couple/steps/OptionalBadge";
import "@/components/couple/steps/steps.css";
import { useEffect, useState } from "react";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import QRCode from "qrcode";
import { INVITATION_TEMPLATES } from "@/lib/couple/invitation-templates";
import { INVITATION_FONTS, INVITATION_PALETTES, getInvitationFont, getInvitationPalette } from "@/lib/couple/invitation-style";
import { ORIGINAL_PALETTE_ID, invitationPaletteFor } from "@/lib/couple/event-theme";
import { FullInvitation, INVITATION_FONT_CLASSES } from "@/components/invite/FullInvitation";
import type { Invitation, PublicInvitation } from "@/lib/couple/invitations";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { FilePicker } from "@/components/shared/FilePicker";

export function InvitationClient({
  initialInvitation,
  coupleNames,
  eventDate,
  allTemplates = true,
  photoEnabled = true,
  previewBase = null,
  photoUrlPrefix = "",
  themePaletteId = null,
}: {
  initialInvitation: Invitation | null;
  coupleNames: string;
  eventDate: string;
  /** The package includes `invitation_all_templates`; else premium designs are locked. */
  allTemplates?: boolean;
  /** The package includes `invitation_photo`; without it a photo can only be taken off. */
  photoEnabled?: boolean;
  /** The invitation as guests get it (narrowed for the shared link), which the live preview draws with the choices made here. */
  previewBase?: PublicInvitation | null;
  /** Where the invitation photos are served from (ends in "/"), so a photo shows in the preview once uploaded. */
  photoUrlPrefix?: string;
  /** The palette the event's colour gives the invitation when none is chosen here (null: the design's own), so the preview matches what guests see. */
  themePaletteId?: string | null;
}) {
  // After the event the invitation is only looked at: the link, the QR code and the preview stay.
  const readOnly = useReadOnly();
  const [invitation, setInvitation] = useState(initialInvitation);
  const [templateId, setTemplateId] = useState(initialInvitation?.template_id ?? INVITATION_TEMPLATES[0].id);
  const [message, setMessage] = useState(initialInvitation?.message ?? "");
  // 0222: null is the template's own font / palette.
  const [fontId, setFontId] = useState<string | null>(getInvitationFont(initialInvitation?.font_id)?.id ?? null);
  const [paletteId, setPaletteId] = useState<string | null>(
    initialInvitation?.palette_id === ORIGINAL_PALETTE_ID ? ORIGINAL_PALETTE_ID : (getInvitationPalette(initialInvitation?.palette_id)?.id ?? null),
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isRemovingPhoto, setIsRemovingPhoto] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  // Group D decision 3: after a save refused as stale, the invitation as
  // someone else left it. The design and message chosen here stay as they
  // are; saving again goes on top of that new version.
  const [stale, setStale] = useState<Invitation | null>(null);
  // Set only after mount — window.location.origin doesn't exist during SSR,
  // so computing it inline would render "" server-side and the real origin
  // client-side, tripping a hydration mismatch on this link's text.
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const inviteUrl = invitation ? `${origin}/invite/${invitation.public_slug}` : null;

  useEffect(() => {
    if (!inviteUrl) {
      setQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(inviteUrl).then(setQrDataUrl).catch(() => setQrDataUrl(null));
  }, [inviteUrl]);

  async function handleGenerate() {
    setError(null);
    setIsSaving(true);
    setJustSaved(false);
    try {
      const saved = await jsonOrThrow(
        await fetch("/api/couple/invitation", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            template_id: templateId,
            message: message || null,
            font_id: fontId,
            palette_id: paletteId,
            ...(invitation?.updated_at ? { updated_at: invitation.updated_at } : {}),
          }),
        })
      );
      setInvitation(saved);
      setStale(null);
      setJustSaved(true);
    } catch (err) {
      if (err instanceof StaleSaveError) {
        // Their version becomes the one the next save goes on top of; the
        // design and message picked here are left alone.
        const current = err.current as Invitation;
        setInvitation(current);
        setStale(current);
      }
      setError(err instanceof Error ? err.message : "Не успеа генерирањето на поканата.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleCopyLink() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      setError("Не успеа копирањето на линкот.");
    }
  }

  async function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setIsUploadingPhoto(true);
    try {
      // The photo is attached to an existing event_invitations
      // row, so a photo picked before "Generate link" has been clicked would
      // silently vanish — create the row first if it doesn't exist yet.
      let current = invitation;
      if (!current) {
        current = await jsonOrThrow(
          await fetch("/api/couple/invitation", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ template_id: templateId, message: message || null, font_id: fontId, palette_id: paletteId }),
          })
        );
        setInvitation(current);
      }
      // SEC-005: straight to Storage with a one-time signed upload (no size
      // limit from our server), then the server checks it is a real image.
      const upload = await jsonOrThrow(await fetch("/api/couple/invitation/photo", { method: "POST" }));
      const { error: uploadError } = await createBrowserSupabaseClient()
        .storage.from("invitation-photos")
        .uploadToSignedUrl(upload.path, upload.token, file, {
          contentType: file.type || "application/octet-stream",
          cacheControl: "31536000",
        });
      if (uploadError) throw new Error("Датотеката не е поддржана слика или е преголема (до 50 MB).");
      const result = await jsonOrThrow(
        await fetch("/api/couple/invitation/photo/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: upload.path }),
        }),
      );
      setInvitation((prev) => (prev ? { ...prev, photo_path: result.photo_path } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа прикачувањето на фотографијата.");
    } finally {
      setIsUploadingPhoto(false);
    }
  }

  async function handlePhotoRemove() {
    if (!window.confirm("Да се избрише фотографијата од поканата?")) return;
    setError(null);
    setIsRemovingPhoto(true);
    try {
      await jsonOrThrow(await fetch("/api/couple/invitation/photo", { method: "DELETE" }));
      setInvitation((prev) => (prev ? { ...prev, photo_path: null } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не успеа бришењето на фотографијата.");
    } finally {
      setIsRemovingPhoto(false);
    }
  }

  // The page guests get, drawn with the choices made here (nothing saved yet counts).
  const previewInvitation: PublicInvitation = {
    ...(previewBase ?? {
      couple_names: coupleNames,
      event_date: eventDate,
      start_time: null,
      event_type: "wedding",
      venue_name: "",
      room_names: [],
      agenda: [],
      locations: [],
      menus: [],
      seating_enabled: false,
    }),
    template_id: templateId,
    message: message || null,
    font_id: fontId,
    palette_id: invitationPaletteFor(paletteId, themePaletteId),
    photo_path: invitation?.photo_path ?? null,
  };
  const previewPhotoUrl = invitation?.photo_path && photoUrlPrefix ? `${photoUrlPrefix}${invitation.photo_path}` : null;

  return (
    <div className="inv-grid">
     <fieldset className="inv-main" disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div>
        <p className="lab-s" style={{ marginBottom: 8 }}>Изберете дизајн</p>
        {/* Inline grid, not the `grid` class: panel.css gives `.vp .grid` a 1010px min-width. */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 12 }}>
          {INVITATION_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => setTemplateId(template.id)}
              aria-pressed={templateId === template.id}
              disabled={template.premium && !allTemplates}
              className="ev"
              style={{
                textAlign: "left",
                cursor: "pointer",
                borderColor: templateId === template.id ? template.accentColor : undefined,
                borderWidth: templateId === template.id ? 2 : 1,
              }}
            >
              <p style={{ fontWeight: 700, margin: 0 }}>{template.name}</p>
              {template.premium ? (
                <p style={{ margin: "2px 0 0", fontSize: 12.5, color: "var(--gold-lo)" }}>
                  {allTemplates ? "Премиум" : "Премиум · заклучено"}
                </p>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      <div role="group" aria-labelledby="invitation-font-label">
        <p id="invitation-font-label" className="lab-s" style={{ marginBottom: 8 }}>
          Фонт
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 12 }}>
          <button type="button" onClick={() => setFontId(null)} aria-pressed={fontId === null} className="ev" style={{ textAlign: "left", cursor: "pointer", minHeight: 44, borderWidth: fontId === null ? 2 : 1, borderColor: fontId === null ? "var(--gold-lo)" : undefined }}>
            <p style={{ fontWeight: 700, margin: 0 }}>Според дизајнот</p>
          </button>
          {INVITATION_FONTS.map((font) => (
            <button
              key={font.id}
              type="button"
              onClick={() => setFontId(font.id)}
              aria-pressed={fontId === font.id}
              className="ev"
              style={{ textAlign: "left", cursor: "pointer", minHeight: 44, borderWidth: fontId === font.id ? 2 : 1, borderColor: fontId === font.id ? "var(--gold-lo)" : undefined }}
            >
              <p className={INVITATION_FONT_CLASSES[font.id]} style={{ margin: 0, fontSize: 22, lineHeight: 1.2 }}>{font.name}</p>
            </button>
          ))}
        </div>
      </div>

      <div role="group" aria-labelledby="invitation-palette-label">
        <p id="invitation-palette-label" className="lab-s" style={{ marginBottom: 8 }}>
          Бои
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 12 }}>
          {/* Without an event colour, "the design's own" is one choice; with one, there are two. */}
          <button type="button" onClick={() => setPaletteId(null)} aria-pressed={paletteId === null || (!themePaletteId && paletteId === ORIGINAL_PALETTE_ID)} className="ev" style={{ textAlign: "left", cursor: "pointer", minHeight: 44, borderWidth: paletteId === null || (!themePaletteId && paletteId === ORIGINAL_PALETTE_ID) ? 2 : 1, borderColor: paletteId === null || (!themePaletteId && paletteId === ORIGINAL_PALETTE_ID) ? "var(--gold-lo)" : undefined }}>
            <p style={{ fontWeight: 700, margin: 0 }}>{themePaletteId ? "Бојата на настанот" : "Според дизајнот"}</p>
            {themePaletteId ? (
              <p className="ev-hint" style={{ margin: "4px 0 0", fontSize: 12 }}>
                {getInvitationPalette(themePaletteId)?.name}
              </p>
            ) : null}
          </button>
          {themePaletteId ? (
            <button type="button" onClick={() => setPaletteId(ORIGINAL_PALETTE_ID)} aria-pressed={paletteId === ORIGINAL_PALETTE_ID} className="ev" style={{ textAlign: "left", cursor: "pointer", minHeight: 44, borderWidth: paletteId === ORIGINAL_PALETTE_ID ? 2 : 1, borderColor: paletteId === ORIGINAL_PALETTE_ID ? "var(--gold-lo)" : undefined }}>
              <p style={{ fontWeight: 700, margin: 0 }}>Оригинални бои на дизајнот</p>
            </button>
          ) : null}
          {INVITATION_PALETTES.map((palette) => (
            <button
              key={palette.id}
              type="button"
              onClick={() => setPaletteId(palette.id)}
              aria-pressed={paletteId === palette.id}
              className="ev"
              style={{ textAlign: "left", cursor: "pointer", minHeight: 44, borderWidth: paletteId === palette.id ? 2 : 1, borderColor: paletteId === palette.id ? "var(--gold-lo)" : undefined }}
            >
              <span aria-hidden="true" style={{ display: "flex", height: 18, marginBottom: 6, borderRadius: 6, overflow: "hidden", border: "1px solid rgba(0,0,0,0.12)" }}>
                <span style={{ flex: 3, background: palette.backgroundStops[0] }} />
                <span style={{ flex: 1, background: palette.textColor }} />
                <span style={{ flex: 1, background: palette.rsvpAccent }} />
                <span style={{ flex: 1, background: palette.lineColor }} />
              </span>
              <p style={{ fontWeight: 700, margin: 0 }}>{palette.name}</p>
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor="invitation-message" className="lab-s">
          Порака <OptionalBadge />
        </label>
      <textarea id="invitation-message" className="fld" placeholder="Порака за вашите гости" aria-label="Порака (опционално)" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={300} rows={3} />
      </div>

      <div>
        <label htmlFor={photoEnabled ? "invitation-photo" : undefined} className="lab-s">
          Фотографија <OptionalBadge />
        </label>
        {photoEnabled ? (
          <FilePicker id="invitation-photo" aria-label="Фотографија (опционално)" buttonLabel="Избери фотографија" showName={false} accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={handlePhotoChange} disabled={isUploadingPhoto || isRemovingPhoto} />
        ) : (
          <p style={{ color: "var(--muted)", fontSize: 13.5, margin: 0 }}>Не е вклучено во вашиот пакет.</p>
        )}
        {isUploadingPhoto ? <p style={{ color: "var(--muted)", fontSize: 13.5 }}>Се прикачува...</p> : null}
        {invitation?.photo_path ? (
          <p style={{ color: "var(--muted)", fontSize: 13.5, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            Фотографијата е прикачена.
            <button type="button" className="btn btn-ghost" disabled={isRemovingPhoto || isUploadingPhoto} onClick={() => void handlePhotoRemove()}>
              {isRemovingPhoto ? "Се брише..." : "Избриши слика"}
            </button>
          </p>
        ) : null}
      </div>

      {error ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{error}</p> : null}
      {stale ? (
        <p role="status" className="change-box" style={{ margin: 0, fontSize: 13.5 }}>
          Сега е зачувано: дизајн <b>{(INVITATION_TEMPLATES.find((t) => t.id === stale.template_id) ?? INVITATION_TEMPLATES[0]).name}</b>
          {getInvitationFont(stale.font_id) ? (
            <>
              , фонт <b>{getInvitationFont(stale.font_id)!.name}</b>
            </>
          ) : null}
          {getInvitationPalette(stale.palette_id) ? (
            <>
              , бои <b>{getInvitationPalette(stale.palette_id)!.name}</b>
            </>
          ) : null}
          {stale.palette_id === ORIGINAL_PALETTE_ID && themePaletteId ? (
            <>
              , бои <b>Оригинални бои на дизајнот</b>
            </>
          ) : null}
          {stale.message ? (
            <>
              , порака: <b>„{stale.message}“</b>
            </>
          ) : (
            ", без порака"
          )}
          . Вашиот избор и порака останаа тука — проверете ги и зачувајте повторно.
        </p>
      ) : null}
      {justSaved && !error ? (
        <p role="status" style={{ color: "var(--ok)", fontSize: 13.5, margin: 0 }}>
          Поканата е зачувана.
        </p>
      ) : null}
      {readOnly ? null : (
        <button type="button" onClick={handleGenerate} disabled={isSaving} className="btn btn-gold inv-save" style={{ alignSelf: "flex-start" }}>
          {isSaving ? "Се зачувува..." : invitation ? "Зачувај промени" : "Генерирај линк"}
        </button>
      )}

     </fieldset>
     <div className="inv-side">
      <div className="panel" style={{ padding: 16 }}>
        <p id="invitation-preview-label" className="lab-s" style={{ marginBottom: 8 }}>Преглед</p>
        {/* The real invitation page (the same components as /invite/<link>), inert: it is only looked at. */}
        <div
          role="region"
          aria-labelledby="invitation-preview-label"
          tabIndex={0}
          className="inv-preview"
          style={{ maxHeight: 560, overflowY: "auto", borderRadius: 12, border: "1px solid var(--line, #e5e0d5)" }}
        >
          <FullInvitation preview slug={invitation?.public_slug ?? "preview"} invitation={previewInvitation} photoUrl={previewPhotoUrl} />
        </div>
      </div>
      {invitation ? (
        <div className="ev inv-share">
          <p style={{ color: "var(--muted)", fontSize: 13.5, margin: 0 }}>Споделете го овој линк:</p>
          <p style={{ wordBreak: "break-all", fontFamily: "var(--data)", fontSize: 13.5 }}>{inviteUrl}</p>
          <button type="button" onClick={handleCopyLink} className="btn btn-ghost">
            {isCopied ? "Копирано!" : "Копирај линк"}
          </button>
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL; next/image has nothing to optimise
            <img src={qrDataUrl} alt="QR код на поканата" style={{ marginTop: 8, height: 160, width: 160 }} />
          ) : null}
        </div>
      ) : null}
     </div>
    </div>
  );
}
