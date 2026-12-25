"use client";

import { useState } from "react";
import { AddPanel } from "@/components/shared/AddPanel";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import {
  createVendorPartner,
  updateVendorPartner,
  deleteVendorPartner,
  uploadVendorPartnerPhoto,
  removeVendorPartnerGalleryPhoto,
} from "@/app/admin/(panel)/vendors/actions";
import { VENDOR_PHOTO_MAX_BYTES, VENDOR_PHOTO_TOO_LARGE } from "@/lib/vendor-partners/photo-limits";
import { getVendorPartnerPhotoUrl } from "@/lib/vendor-partners/photo-url";
import { FilePicker } from "@/components/shared/FilePicker";
import { VENDOR_PARTNER_CATEGORIES } from "@/lib/vendor-partners/categories";
import { CATEGORY_LABELS } from "@/components/vendor-partners/PartnerCard";
import type { VendorPartner } from "@/lib/vendor-partners/partners";

type Draft = {
  category: VendorPartner["category"];
  name: string;
  city: string;
  shortDescription: string;
  fullDescription: string;
  phone: string;
  viberPhone: string;
  whatsappPhone: string;
  websiteUrl: string;
  instagramUrl: string;
  facebookUrl: string;
  isFeatured: boolean;
};

const EMPTY: Draft = {
  category: "music",
  name: "",
  city: "",
  shortDescription: "",
  fullDescription: "",
  phone: "",
  viberPhone: "",
  whatsappPhone: "",
  websiteUrl: "",
  instagramUrl: "",
  facebookUrl: "",
  isFeatured: false,
};

function toInput(d: Draft) {
  return {
    category: d.category,
    name: d.name,
    city: d.city,
    shortDescription: d.shortDescription,
    fullDescription: d.fullDescription || null,
    phone: d.phone || null,
    viberPhone: d.viberPhone || null,
    whatsappPhone: d.whatsappPhone || null,
    websiteUrl: d.websiteUrl || null,
    instagramUrl: d.instagramUrl || null,
    facebookUrl: d.facebookUrl || null,
    isFeatured: d.isFeatured,
  };
}

export function VendorPartnersClient({ vendors }: { vendors: VendorPartner[] }) {
  const router = useRouter();
  // Bumped after each save so the add form starts empty again.
  const [addKey, setAddKey] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  async function remove(vendorId: string, name: string) {
    if (!window.confirm(`Да се избрише „${name}“?`)) return;
    setRemoving(vendorId);
    setStatus(null);
    const result = await attempt(() => deleteVendorPartner({ vendorId }));
    setRemoving(null);
    if (result.ok) router.refresh();
    else setStatus(result.error);
  }

  return (
    <>
      <AddPanel title="Додади соработник" defaultOpen={vendors.length === 0}>
        <VendorForm
          key={addKey}
          vendorId={null}
          initial={EMPTY}
          coverPhotoPath={null}
          galleryPhotoPaths={[]}
          onDone={() => {
            setAddKey((k) => k + 1);
            router.refresh();
          }}
        />
      </AddPanel>
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Соработници</h2>
        </div>
        {status ? <p className="s1-empty">{status}</p> : null}
        {vendors.length === 0 ? <p className="s1-empty">Нема соработници. Додадете го првиот погоре.</p> : null}
        {vendors.map((v) => (
          <div key={v.id} className="vp-row">
            <div className="vp-row-main">
              <b>{v.name}</b>
              <span className="muted">
                {CATEGORY_LABELS[v.category]}, {v.city}
                {v.is_featured ? ", издвоено" : ""}
              </span>
              <p>{v.short_description}</p>
            </div>
            <div className="vp-row-do">
              <button type="button" className="tbl-link" onClick={() => setEditingId(v.id)}>
                Уреди
              </button>
              <button type="button" className="tbl-link is-bad" disabled={removing === v.id} onClick={() => void remove(v.id, v.name)}>
                Избриши
              </button>
            </div>
            {editingId === v.id ? (
              <VendorForm
                vendorId={v.id}
                initial={{
                  category: v.category,
                  name: v.name,
                  city: v.city,
                  shortDescription: v.short_description,
                  fullDescription: v.full_description ?? "",
                  phone: v.phone ?? "",
                  viberPhone: v.viber_phone ?? "",
                  whatsappPhone: v.whatsapp_phone ?? "",
                  websiteUrl: v.website_url ?? "",
                  instagramUrl: v.instagram_url ?? "",
                  facebookUrl: v.facebook_url ?? "",
                  isFeatured: v.is_featured,
                }}
                coverPhotoPath={v.cover_photo_path}
                galleryPhotoPaths={v.gallery_photo_paths}
                onCancel={() => setEditingId(null)}
                onDone={() => {
                  setEditingId(null);
                  router.refresh();
                }}
              />
            ) : null}
          </div>
        ))}
      </section>
    </>
  );
}

function VendorForm({
  vendorId,
  initial,
  coverPhotoPath,
  galleryPhotoPaths,
  onDone,
  onCancel,
}: {
  vendorId: string | null;
  initial: Draft;
  coverPhotoPath: string | null;
  galleryPhotoPaths: string[];
  onDone: () => void;
  /** Closes the form without saving; the add form has none, it folds by its title. */
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const input = toInput(draft);
    const result = await attempt<unknown>(() => (vendorId ? updateVendorPartner({ vendorId, ...input }) : createVendorPartner(input)));
    setPending(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  async function upload(purpose: "cover" | "gallery", e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Cleared, so the same file can be picked again after an error.
    e.target.value = "";
    if (!file || !vendorId) return;
    if (file.size > VENDOR_PHOTO_MAX_BYTES) return setError(VENDOR_PHOTO_TOO_LARGE);
    setPending(true);
    setError(null);
    try {
      const result = await uploadVendorPartnerPhoto({ vendorId, purpose, file });
      if (!result.ok) setError(result.error);
    } catch {
      setError("Фотографијата не се прикачи. Обидете се повторно.");
    } finally {
      setPending(false);
    }
  }

  async function removeGalleryPhoto(path: string) {
    if (!vendorId) return;
    setPending(true);
    setError(null);
    const result = await attempt(() => removeVendorPartnerGalleryPhoto({ vendorId, path }));
    setPending(false);
    if (!result.ok) setError(result.error);
  }

  const uid = vendorId ?? "new";
  const coverUrl = getVendorPartnerPhotoUrl(coverPhotoPath);

  return (
    <form onSubmit={save} className="vp-form">
      {error ? <p className="s1-empty vp-form-wide">{error}</p> : null}
      <div>
        <label className="lab-s" htmlFor={`vp-category-${uid}`}>
          Категорија
        </label>
        <select id={`vp-category-${uid}`} className="fld" value={draft.category} onChange={(e) => set({ category: e.target.value as Draft["category"] })}>
          {VENDOR_PARTNER_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-name-${uid}`}>
          Име
        </label>
        <input id={`vp-name-${uid}`} className="fld" value={draft.name} onChange={(e) => set({ name: e.target.value })} required />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-city-${uid}`}>
          Град
        </label>
        <input id={`vp-city-${uid}`} className="fld" value={draft.city} onChange={(e) => set({ city: e.target.value })} required />
      </div>
      <div className="vp-form-short">
        <label className="lab-s" htmlFor={`vp-short-${uid}`}>
          Краток опис
        </label>
        <input id={`vp-short-${uid}`} className="fld" value={draft.shortDescription} onChange={(e) => set({ shortDescription: e.target.value })} required />
      </div>
      <div className="vp-form-wide">
        <label className="lab-s" htmlFor={`vp-full-${uid}`}>
          Целосен опис
        </label>
        <textarea id={`vp-full-${uid}`} className="fld" rows={2} value={draft.fullDescription} onChange={(e) => set({ fullDescription: e.target.value })} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-phone-${uid}`}>
          Телефон
        </label>
        <input id={`vp-phone-${uid}`} className="fld" value={draft.phone} onChange={(e) => set({ phone: e.target.value })} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-viber-${uid}`}>
          Viber
        </label>
        <input id={`vp-viber-${uid}`} className="fld" value={draft.viberPhone} onChange={(e) => set({ viberPhone: e.target.value })} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-whatsapp-${uid}`}>
          WhatsApp
        </label>
        <input id={`vp-whatsapp-${uid}`} className="fld" value={draft.whatsappPhone} onChange={(e) => set({ whatsappPhone: e.target.value })} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-website-${uid}`}>
          Веб-страница
        </label>
        <input id={`vp-website-${uid}`} className="fld" value={draft.websiteUrl} onChange={(e) => set({ websiteUrl: e.target.value })} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-instagram-${uid}`}>
          Instagram
        </label>
        <input id={`vp-instagram-${uid}`} className="fld" value={draft.instagramUrl} onChange={(e) => set({ instagramUrl: e.target.value })} />
      </div>
      <div>
        <label className="lab-s" htmlFor={`vp-facebook-${uid}`}>
          Facebook
        </label>
        <input id={`vp-facebook-${uid}`} className="fld" value={draft.facebookUrl} onChange={(e) => set({ facebookUrl: e.target.value })} />
      </div>
      {vendorId ? (
        <div className="vp-media vp-form-wide">
          <div>
            <label className="lab-s" htmlFor={`vp-cover-${uid}`}>
              Насловна фотографија
            </label>
            {coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- public storage URL, shown as uploaded
              <img className="vp-photo" src={coverUrl} alt={`Насловна фотографија на ${draft.name}`} />
            ) : null}
            <FilePicker id={`vp-cover-${uid}`} buttonLabel={coverUrl ? "Смени фотографија" : "Избери фотографија"} showName={false} accept="image/*" onChange={(e) => void upload("cover", e)} disabled={pending} />
          </div>
          <div>
            <label className="lab-s" htmlFor={`vp-gallery-${uid}`}>
              Додади фотографија во галеријата ({galleryPhotoPaths.length})
            </label>
            <FilePicker id={`vp-gallery-${uid}`} buttonLabel="Избери фотографија" showName={false} accept="image/*" onChange={(e) => void upload("gallery", e)} disabled={pending} />
            {galleryPhotoPaths.length > 0 ? (
              <div className="vp-photos">
                {galleryPhotoPaths.map((p, i) => (
                  <figure key={p}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- public storage URL, shown as uploaded */}
                    <img className="vp-photo" src={getVendorPartnerPhotoUrl(p) ?? undefined} alt={`Фотографија ${i + 1} од галеријата`} />
                    <button type="button" className="btn btn-ghost" disabled={pending} aria-label={`Отстрани фотографија ${i + 1}`} onClick={() => void removeGalleryPhoto(p)}>
                      Отстрани
                    </button>
                  </figure>
                ))}
              </div>
            ) : null}
          </div>
          <p className="muted">Фотографиите стануваат видливи на платформата веднаш штом се прикачени.</p>
        </div>
      ) : null}
      <div className="s1-price-foot vp-form-wide">
        <label>
          <input type="checkbox" checked={draft.isFeatured} onChange={(e) => set({ isFeatured: e.target.checked })} /> Издвоено
        </label>
        <span className="s1-price-actions">
          {onCancel ? (
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={onCancel}>
              Откажи
            </button>
          ) : null}
          <button type="submit" className="btn btn-gold" disabled={pending}>
            Зачувај
          </button>
        </span>
      </div>
    </form>
  );
}
