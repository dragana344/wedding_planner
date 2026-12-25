"use client";

import { OptionalBadge } from "@/components/couple/steps/OptionalBadge";
import "@/components/couple/steps/steps.css";
import { useEffect, useState } from "react";
import { useCanDelete, useReadOnly } from "@/components/shared/ReadOnlyContext";
import QRCode from "qrcode";
import { INVITATION_TEMPLATES } from "@/lib/couple/invitation-templates";
import { INVITATION_FONTS, INVITATION_PALETTES, getInvitationFont, getInvitationPalette } from "@/lib/couple/invitation-style";
import { ORIGINAL_PALETTE_ID, invitationPaletteFor } from "@/lib/couple/event-theme";
import { FullInvitation, INVITATION_FONT_CLASSES, InvitationCard, splitNames } from "@/components/invite/FullInvitation";
import type { Invitation, PublicInvitation } from "@/lib/couple/invitations";
import { StaleSaveError, jsonOrThrow } from "@/lib/couple/client-utils";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { FilePicker } from "@/components/shared/FilePicker";

/** What each font is shown with: the two first names, or the first two words of an event that is not of a couple. */
function sampleOf(names: string): string {
  const pair = splitNames(names);
  return pair ? pair.map((name) => name.split(/\s+/)[0]).join(" и ") : names.split(/\s+/).slice(0, 2).join(" ");
}

/** The sample in one font: its own size, less in a narrow card, and on two lines where one line would be too small to judge. */
function FontSample({ text, size, glyphEm, className = "" }: { text: string; size: number; glyphEm: number; className?: string }) {
  const lastSpace = text.lastIndexOf(" ");
  const fits = (letters: number) => `calc(100cqw / ${(letters * glyphEm * 1.1).toFixed(2)})`;
  const twoLines = `min(${Math.min(20, Math.round(8.4 / glyphEm))}px, ${fits(Math.max(lastSpace, text.length - lastSpace - 1))})`;
  return (
    <span aria-hidden className={`inv-opt-v ${className}`}>
      <span style={{ fontSize: `min(${size}px, max(${fits(text.length)}, ${twoLines}))` }}>{text}</span>
    </span>
  );
}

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
  const canDelete = useCanDelete();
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
  const sample = sampleOf(coupleNames);
  const previewPhotoUrl = invitation?.photo_path && photoUrlPrefix ? `${photoUrlPrefix}${invitation.photo_path}` : null;

  return (
    <div className="inv-page">
     <div className="inv-grid">
      <fieldset className="inv-main" disabled={!canDelete}>
       <fieldset className="inv-choices" disabled={readOnly}>
       <section className="panel inv-sec inv-sec-designs" role="group" aria-labelledby="invitation-design-label">
        <h2 id="invitation-design-label" className="panel-t">Дизајн</h2>
        <div className="inv-designs">
          {INVITATION_TEMPLATES.map((template) => (
            <button key={template.id} type="button" className="inv-design" onClick={() => setTemplateId(template.id)} aria-pressed={templateId === template.id} disabled={template.premium && !allTemplates}>
              <InvitationCard templateId={template.id} coupleNames={coupleNames} eventDate={eventDate} />
              <span className="inv-design-n">
                <b>{template.name}</b>
                {template.premium ? <span className="inv-prem">{allTemplates ? "Премиум" : "Премиум, заклучено"}</span> : null}
              </span>
            </button>
          ))}
        </div>
       </section>

       <section className="panel inv-sec" role="group" aria-labelledby="invitation-font-label">
        <h2 id="invitation-font-label" className="panel-t">Фонт</h2>
        <div className="inv-opts">
          <button type="button" className="inv-opt" onClick={() => setFontId(null)} aria-pressed={fontId === null}>
            <FontSample text={sample} size={18} glyphEm={0.6} className="inv-opt-auto" />
            <span className="inv-opt-n">Според дизајнот</span>
          </button>
          {INVITATION_FONTS.map((font) => (
            <button key={font.id} type="button" className="inv-opt" onClick={() => setFontId(font.id)} aria-pressed={fontId === font.id}>
              <FontSample text={sample} size={Math.round(font.displayFontSize * 0.5)} glyphEm={font.displayGlyphEm} className={INVITATION_FONT_CLASSES[font.id]} />
              <span className="inv-opt-n">{font.name}</span>
            </button>
          ))}
        </div>
       </section>

       <section className="panel inv-sec" role="group" aria-labelledby="invitation-palette-label">
        <h2 id="invitation-palette-label" className="panel-t">Бои</h2>
        <div className="inv-opts">
          {/* Without an event colour, "the design's own" is one choice; with one, there are two. */}
          <button type="button" className="inv-opt" onClick={() => setPaletteId(null)} aria-pressed={paletteId === null || (!themePaletteId && paletteId === ORIGINAL_PALETTE_ID)}>
            {themePaletteId ? <PaletteSwatch id={themePaletteId} /> : <span aria-hidden className="inv-sw inv-sw-auto" />}
            <span className="inv-opt-n">
              {themePaletteId ? "Бојата на настанот" : "Според дизајнот"}
              {themePaletteId ? <small>{getInvitationPalette(themePaletteId)?.name}</small> : null}
            </span>
          </button>
          {themePaletteId ? (
            <button type="button" className="inv-opt" onClick={() => setPaletteId(ORIGINAL_PALETTE_ID)} aria-pressed={paletteId === ORIGINAL_PALETTE_ID}>
              <span aria-hidden className="inv-sw inv-sw-auto" />
              <span className="inv-opt-n">Оригинални бои на дизајнот</span>
            </button>
          ) : null}
          {INVITATION_PALETTES.map((palette) => (
            <button key={palette.id} type="button" className="inv-opt" onClick={() => setPaletteId(palette.id)} aria-pressed={paletteId === palette.id}>
              <PaletteSwatch id={palette.id} />
              <span className="inv-opt-n">{palette.name}</span>
            </button>
          ))}
        </div>
       </section>
       </fieldset>

       <section className="panel inv-sec inv-own">
        <div>
          <h2 className="panel-t">
            <label htmlFor="invitation-message">Порака</label> <OptionalBadge />
          </h2>
          <textarea id="invitation-message" className="fld" placeholder="Порака за вашите гости" aria-label="Порака (опционално)" value={message} onChange={(e) => setMessage(e.target.value)} disabled={readOnly} maxLength={300} rows={4} />
        </div>
        <div>
          <h2 className="panel-t">
            <label htmlFor={photoEnabled ? "invitation-photo" : undefined}>Фотографија</label> <OptionalBadge />
          </h2>
          {photoEnabled ? (
            <FilePicker id="invitation-photo" aria-label="Фотографија (опционално)" buttonLabel="Избери фотографија" showName={false} accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={handlePhotoChange} disabled={readOnly || isUploadingPhoto || isRemovingPhoto} />
          ) : (
            <p className="inv-note">Не е вклучено во вашиот пакет.</p>
          )}
          {isUploadingPhoto ? <p className="inv-note">Се прикачува...</p> : null}
          {invitation?.photo_path ? (
            <div className="inv-photo">
              {previewPhotoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- a small copy of the photo already in the preview
                <img src={previewPhotoUrl} alt="" width={56} height={74} />
              ) : null}
              <p className="inv-note">Фотографијата е прикачена.</p>
              <button type="button" className="btn btn-ghost" disabled={isRemovingPhoto || isUploadingPhoto} onClick={() => void handlePhotoRemove()}>
                {isRemovingPhoto ? "Се брише..." : "Избриши слика"}
              </button>
            </div>
          ) : null}
        </div>
       </section>
      </fieldset>

      <div className="inv-side">
       <div className="panel inv-stage">
        <h2 id="invitation-preview-label" className="panel-t">Преглед</h2>
        {/* The real invitation page (the same components as /invite/<link>), inert: it is only looked at. */}
        <div role="region" aria-labelledby="invitation-preview-label" tabIndex={0} className="inv-preview">
          <FullInvitation preview slug={invitation?.public_slug ?? "preview"} invitation={previewInvitation} photoUrl={previewPhotoUrl} />
        </div>
        {error ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{error}</p> : null}
        {stale ? (
          <p role="status" className="change-box" style={{ margin: 0, fontSize: "var(--fs-md)" }}>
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
            . Вашиот избор и порака останаа тука - проверете ги и зачувајте повторно.
          </p>
        ) : null}
        {justSaved && !error ? (
          <p role="status" style={{ color: "var(--ok)", fontSize: "var(--fs-md)", margin: 0 }}>
            Поканата е зачувана.
          </p>
        ) : null}
        {readOnly ? null : (
        <button type="button" onClick={handleGenerate} disabled={isSaving} className="btn btn-gold inv-save">
          {isSaving ? "Се зачувува..." : invitation ? "Зачувај промени" : "Генерирај линк"}
        </button>
      )}
       </div>
      </div>
     </div>

     {invitation ? (
       <section className="panel inv-share" aria-labelledby="invitation-share-label">
        {qrDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL; next/image has nothing to optimise
          <img src={qrDataUrl} alt="QR код на поканата" width={132} height={132} />
        ) : null}
        <div className="inv-share-b">
          <h2 id="invitation-share-label" className="panel-t">Споделете ја поканата</h2>
          <p className="inv-note">Испратете го линкот на гостите или покажете го QR-кодот.</p>
          <div className="inv-link">
            <span>{inviteUrl}</span>
            <button type="button" onClick={handleCopyLink} className="btn btn-ghost">
              {isCopied ? "Копирано!" : "Копирај линк"}
            </button>
          </div>
        </div>
       </section>
     ) : null}
    </div>
  );
}

/** A palette as it lands on the card: the paper, the text, the lines and the buttons. */
function PaletteSwatch({ id }: { id: string }) {
  const palette = getInvitationPalette(id);
  if (!palette) return null;
  return (
    <span aria-hidden className="inv-sw" style={{ background: palette.background }}>
      <i style={{ background: palette.textColor }} />
      <i style={{ background: palette.lineColor }} />
      <i style={{ background: palette.rsvpAccent }} />
    </span>
  );
}
