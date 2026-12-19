import { headers } from "next/headers";
import Link from "next/link";
import { FEATURES } from "@/lib/entitlements/features";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import { CopyButton } from "@/components/shared/CopyButton";
import { getCouplePackage, listPackagesForDisplay, type CouplePackage } from "@/lib/entitlements/packages";
import "./packages.css";

// Private area: not indexed, and re-checked on every visit. No payments exist
// yet, so this is a read-only comparison (admin dashboard spec §4.4 / E3); the
// venue activates a package, hence the contact at the top.
export const dynamic = "force-dynamic";

// `co_organizers` is left out: side co-organizers are retired (0226), so there is nothing to add.
const EVENT_FEATURES = FEATURES.filter((f) => f.scope === "event" && f.key !== "co_organizers");

function ContactVenue({ venue }: { venue: CouplePackage }) {
  const { venuePhone, venueEmail } = venue;
  const href = venuePhone ? `tel:${venuePhone.replace(/[^\d+]/g, "")}` : venueEmail ? `mailto:${venueEmail}` : null;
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
        <div className="pk-grid">
          {packages.map((pkg) => (
            <section key={pkg.id} className={`panel pk-card${pkg.id === active?.id ? " is-active" : ""}`} aria-label={pkg.name}>
              <div className="panel-h">
                <h2 className="panel-t">{pkg.name}</h2>
                {pkg.id === active?.id ? <span className="pill p-ok">Активен</span> : null}
              </div>
              <div className="pk-body">
                {pkg.description ? <p className="pk-desc">{pkg.description}</p> : null}
                <p className="pk-count">
                  Вклучено: {EVENT_FEATURES.filter((f) => pkg.features[f.key].enabled).length} од {EVENT_FEATURES.length}
                </p>
                <ul className="pk-list">
                  {EVENT_FEATURES.map((feature) => {
                    const resolved = pkg.features[feature.key];
                    // Switch features are plain on/off (green/red). A limit
                    // feature that's on is further split: an actual numeric
                    // cap is "limited" (yellow), distinct from both "off
                    // entirely" (red) and "on with no cap" (green).
                    const variant = !resolved.enabled ? "p-bad" : feature.kind === "limit" && resolved.limit !== null ? "p-warn" : "p-ok";
                    const value = !resolved.enabled
                      ? "Заклучено"
                      : feature.kind === "switch"
                        ? "Вклучено"
                        : resolved.limit === null
                          ? "Неограничено"
                          : String(resolved.limit);
                    return (
                      <li key={feature.key}>
                        <span>{feature.label}</span>
                        <span className={`pill ${variant}`}>{value}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>
          ))}
        </div>
        <StepBar n={9} flow={flow} />
      </div>
    </main>
  );
}
