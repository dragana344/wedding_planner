"use client";

import { useFeatureLocked } from "@/components/shared/LockedFeaturesContext";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useState } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { ImageLightbox } from "./ImageLightbox";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { getShowcasePhotoUrl, listShowcasePhotos, type ShowcasePhoto } from "@/lib/venue/showcase";
import { addShowcasePhotoViaApi, deleteShowcasePhotoViaApi } from "@/lib/venue/showcase-client";
import { errorMessage } from "@/lib/venue/user-error";

/**
 * The event's promotion photos: list, upload, delete and the enlarged view.
 * A hook plus its markup, because the host has to call the hook at a fixed
 * place among its own effects (the list is requested on mount, in order with
 * the other mount requests) and the enlarged view renders at the end of the
 * window, apart from the fieldset. `onError` is the window's main error line:
 * starting a photo action clears it and a failed one writes to it.
 */
export function useShowcasePhotos(eventId: string, onError: (message: string | null) => void) {
  const { token: managerToken } = useManagerElevation();
  const [showcasePhotos, setShowcasePhotos] = useState<ShowcasePhoto[] | null>(null);
  const [isUploadingShowcase, setIsUploadingShowcase] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  async function refreshShowcasePhotos() {
    setShowcasePhotos(await listShowcasePhotos(eventId));
  }

  useEffect(() => {
    refreshShowcasePhotos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId]);

  async function handleShowcaseUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    onError(null);
    setIsUploadingShowcase(true);
    try {
      await addShowcasePhotoViaApi(eventId, file, managerToken);
      await refreshShowcasePhotos();
    } catch (err) {
      onError(errorMessage(err, "Не успеа прикачувањето на фотографијата. Обидете се повторно."));
    } finally {
      setIsUploadingShowcase(false);
    }
  }

  async function handleShowcaseDelete(photoId: string) {
    onError(null);
    try {
      await deleteShowcasePhotoViaApi(eventId, photoId, managerToken);
      await refreshShowcasePhotos();
    } catch (err) {
      onError(errorMessage(err, "Не успеа бришењето на фотографијата. Обидете се повторно."));
    }
  }

  return { showcasePhotos, isUploadingShowcase, lightboxUrl, setLightboxUrl, handleShowcaseUpload, handleShowcaseDelete };
}

export type ShowcasePhotos = ReturnType<typeof useShowcasePhotos>;

export function EventShowcasePhotos({ showcase }: { showcase: ShowcasePhotos }) {
  const { showcasePhotos, isUploadingShowcase, setLightboxUrl, handleShowcaseUpload, handleShowcaseDelete } = showcase;
  const { managerName } = useManagerElevation();
  const venueReadOnly = useReadOnly();
  const canEdit = Boolean(managerName) && !venueReadOnly;
  // Photos added earlier stay and can be removed; the server refuses a new one.
  const notInPackage = useFeatureLocked("showcase_photos") && canEdit;
  return (
    <fieldset className="ev-fieldset">
      <legend className="lab-s">Фотографии за промоција</legend>
      {showcasePhotos === null ? (
        <p className="ev-hint">Се вчитува...</p>
      ) : showcasePhotos.length === 0 ? (
        notInPackage ? null : <p className="ev-hint" style={{ marginBottom: 10 }}>Нема фотографии сè уште.</p>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
          {showcasePhotos.map((photo) => {
            const url = getShowcasePhotoUrl(photo.photo_path);
            return (
              <div key={photo.id} style={{ position: "relative" }}>
                <button type="button" onClick={() => setLightboxUrl(url)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" style={{ width: 64, height: 64, borderRadius: 10, objectFit: "cover" }} />
                </button>
                {!canEdit ? null : (
                  <button
                    type="button"
                    onClick={() => handleShowcaseDelete(photo.id)}
                    aria-label="Отстрани фотографија"
                    className="sq"
                    style={{
                      position: "absolute",
                      top: -6,
                      right: -6,
                      width: 22,
                      height: 22,
                      color: "var(--bad)",
                      background: "var(--surface)",
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!canEdit ? null : notInPackage ? (
        <p className="ev-hint">Фотографиите за промоција не се вклучени во вашиот пакет.</p>
      ) : (
        <label className="btn btn-ghost" style={{ display: "inline-flex", cursor: "pointer" }}>
          <Icon name="plus" size="sm" />
          {isUploadingShowcase ? "Се прикачува..." : "Додади фотографија"}
          <input
            type="file"
            accept="image/*"
            onChange={handleShowcaseUpload}
            style={{ display: "none" }}
            disabled={isUploadingShowcase}
          />
        </label>
      )}
    </fieldset>
  );
}

export function ShowcaseLightbox({ showcase }: { showcase: ShowcasePhotos }) {
  const { lightboxUrl, setLightboxUrl } = showcase;
  return lightboxUrl ? (
    <ImageLightbox src={lightboxUrl} alt="" onClose={() => setLightboxUrl(null)} />
  ) : null;
}
