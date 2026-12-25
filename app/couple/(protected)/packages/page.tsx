import { headers } from "next/headers";
import Link from "next/link";
import { FEATURES, type FeatureDef, type FeatureKey } from "@/lib/entitlements/features";
import { Icon } from "@/components/venue/shell/Icon";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import { CopyButton } from "@/components/shared/CopyButton";
import { getCouplePackage, listPackagesForDisplay, type CouplePackage, type PackageForDisplay } from "@/lib/entitlements/packages";
import "./packages.css";

// Private area: not indexed, and re-checked on every visit. No payments exist
// yet, so this is a read-only comparison (admin dashboard spec §4.4 / E3); the
// venue activates a package, hence the contact at the top.
export const dynamic = "force-dynamic";

// `co_organizers` is left out: side co-organizers are retired (0226), so there is nothing to add.
const EVENT_FEATURES = FEATURES.filter((f) => f.scope === "event" && f.key !== "co_organizers");

/** The comparison in three parts, in the order a couple meets them. A feature not named here lands in the last one. */
const GROUPS: { title: string; keys: FeatureKey[] }[] = [
  {
    title: "Покана и гости",
    keys: ["invitation", "invitation_all_templates", "invitation_photo", "personal_invite_links", "reminders", "max_guests"],
  },
  { title: "Планирање", keys: ["agenda", "locations", "seating", "custom_menu", "checklist", "budget", "notes", "print_qr"] },
  { title: "Фотографии и честитки", keys: [] },
];
const NAMED = new Set(GROUPS.flatMap((g) => g.keys));
const GROUPED = GROUPS.map((g, i) => ({
  title: g.title,
  features:
    i === GROUPS.length - 1
      ? EVENT_FEATURES.filter((f) => !NAMED.has(f.key))
      : g.keys.flatMap((k) => EVENT_FEATURES.filter((f) => f.key === k)),
}));

/** The plan's description is one line of parts ("20 GB · 2.000 ден. · чување 30 дена"): the price apart, the rest as a list. */
function readDescription(description: string | null): { price: string | null; parts: string[] } {
  const parts = (description ?? "").split("·").map((x) => x.trim()).filter(Boolean);
  const at = parts.findIndex((x) => /^[\d.]+\s*ден\.?$/.test(x));
  if (at >= 0) return { price: parts[at], parts: parts.filter((_, i) => i !== at) };
  const free = parts[0]?.match(/^Бесплатно[,.]?\s*(.*)$/);
  if (free) return { price: "Бесплатно", parts: [free[1], ...parts.slice(1)].filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1)) };
  return { price: null, parts };
}

function limitOf(pkg: PackageForDisplay, f: FeatureDef): number {
  const r = pkg.features[f.key];
  return !r.enabled ? -1 : f.kind === "switch" ? 1 : (r.limit ?? Infinity);
}

/** What a package adds: everything in the one before it, when that is so, and only the differences after it. */
function addsTo(pkg: PackageForDisplay, before: PackageForDisplay | undefined): { base: string | null; features: FeatureDef[] } {
  const own = EVENT_FEATURES.filter((f) => pkg.features[f.key].enabled);
  const builds = before && EVENT_FEATURES.some((f) => before.features[f.key].enabled) && EVENT_FEATURES.every((f) => limitOf(pkg, f) >= limitOf(before, f));
  return builds ? { base: before.name, features: own.filter((f) => limitOf(pkg, f) > limitOf(before, f)) } : { base: null, features: own };
}

/** Two limits the package's own line may already say ("20 GB", "чување 30 дена"): those are not listed a second time. */
const SAID_AS: Partial<Record<FeatureKey, string>> = { storage_gb: "GB", photo_retention_days: "ден" };
function saidIn(parts: string[], pkg: PackageForDisplay, f: FeatureDef): boolean {
  const unit = SAID_AS[f.key];
  return unit !== undefined && parts.some((x) => new RegExp(`(^|\\D)${pkg.features[f.key].limit}\\s*${unit}`).test(x));
}

function valueOf(pkg: PackageForDisplay, f: FeatureDef): string {
  const r = pkg.features[f.key];
  return r.limit === null ? "Без лимит" : String(r.limit);
}

function venueHref({ venuePhone, venueEmail }: CouplePackage): string | null {
  return venuePhone ? `tel:${venuePhone.replace(/[^\d+]/g, "")}` : venueEmail ? `mailto:${venueEmail}` : null;
}

function ContactVenue({ venue }: { venue: CouplePackage }) {
  const { venuePhone } = venue;
  const href = venueHref(venue);
  return (
    <div className="pk-contact">
      {href ? (
        <a className="btn btn-gold" href={href}>
          Контактирај го салонот
        </a>
      ) : (
        <Link className="btn btn-gold" href="/couple/support">
          Контактирај го салонот
        </Link>
      )}
      {venuePhone ? <CopyButton text={venuePhone} label={`Копирај број: ${venuePhone}`} /> : null}
    </div>
  );
}

export default async function PackagesPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [packages, flow] = await Promise.all([listPackagesForDisplay(), getStepFlow(eventId)]);
  const venue = await getCouplePackage(eventId, packages);
  const active = packages.find((p) => p.id === venue.activePackageId);
  const contact = venueHref(venue) ?? "/couple/support";

  return (
    <main>
      <div className="cs-page">
        <CoupleHeader title="Пакети" subtitle="Што вклучува секој пакет" />
        <StepIntro n={9} />
        <section className="pk-now" aria-labelledby="pk-now-title">
          <div className="pk-now-text">
            <h2 id="pk-now-title">{active ? `Вашиот активен пакет: ${active.name}` : "Вашиот пакет е договорен со салонот"}</h2>
            <p>
              {active
                ? `Пакетот го обезбедува ${venue.venueName}. За друг пакет контактирајте го салонот.`
                : `Што е вклучено кај вас го одредува ${venue.venueName}. За некој од пакетите подолу контактирајте го салонот.`}
            </p>
          </div>
          <ContactVenue venue={venue} />
        </section>
        <section className="cs-card pk-offers" aria-label="Пакети">
          {packages.map((pkg, i) => {
            const { price, parts } = readDescription(pkg.description);
            const { base, features: added } = addsTo(pkg, packages[i - 1]);
            const features = added.filter((f) => !saidIn(parts, pkg, f));
            const isActive = pkg.id === active?.id;
            return (
              <article key={pkg.id} className={`pk-offer${isActive ? " is-active" : ""}`}>
                <div className="pk-offer-name">
                  <h2>{pkg.name}</h2>
                  <p className="pk-price">{price ?? "Цената ја кажува салонот"}</p>
                </div>
                <div className="pk-offer-what">
                  {base ? <p className="pk-base">Сè од {base}, плус:</p> : features.length > 0 ? <p className="pk-base">Вклучено:</p> : null}
                  {parts.length + features.length === 0 ? <p className="pk-base">Ништо од списокот подолу не е вклучено.</p> : null}
                  <ul className="pk-ticks">
                    {parts.map((x) => (
                      <li key={x}>
                        <Icon name="check" size="sm" />
                        <span>{x[0].toUpperCase() + x.slice(1)}</span>
                      </li>
                    ))}
                    {features.map((f) => (
                      <li key={f.key}>
                        <Icon name="check" size="sm" />
                        <span>
                          {f.label}
                          {f.kind === "limit" ? `: ${valueOf(pkg, f).toLowerCase()}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                {isActive ? (
                  <span className="pill p-ok">Вашиот пакет</span>
                ) : (
                  <a className="btn btn-ghost" href={contact} aria-label={`Побарај го пакетот ${pkg.name} од салонот`}>
                    Побарај {pkg.name}
                  </a>
                )}
              </article>
            );
          })}
        </section>

        <details className="cs-card pk-compare">
          <summary>
            Споредба на сите пакети
            <Icon name="down" size="sm" className="pk-chev" />
          </summary>
        <div className="pk-table-wrap">
          <table className="pk-table">
            <thead>
              <tr>
                <th scope="col">Што вклучува</th>
                {packages.map((pkg) => (
                  <th key={pkg.id} scope="col" className={pkg.id === active?.id ? "is-active" : undefined}>
                    {pkg.name}
                  </th>
                ))}
              </tr>
            </thead>
            {GROUPED.map((g) => (
              <tbody key={g.title}>
                <tr className="pk-group">
                  <th scope="colgroup" colSpan={packages.length + 1}>
                    {g.title}
                  </th>
                </tr>
                {g.features.map((feature) => (
                  <tr key={feature.key}>
                    <th scope="row">{feature.label}</th>
                    {packages.map((pkg) => {
                      const on = pkg.features[feature.key].enabled;
                      return (
                        <td key={pkg.id} className={`${on ? "" : "is-off"}${pkg.id === active?.id ? " is-active" : ""}`}>
                          {!on ? (
                            <>
                              <span aria-hidden="true">-</span>
                              <span className="sr-only">Не</span>
                            </>
                          ) : feature.kind === "switch" ? (
                            <>
                              <Icon name="check" size="sm" />
                              <span className="sr-only">Да</span>
                            </>
                          ) : (
                            valueOf(pkg, feature)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        </details>
        <StepBar n={9} flow={flow} />
      </div>
    </main>
  );
}
