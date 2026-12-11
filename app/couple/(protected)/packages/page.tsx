import { headers } from "next/headers";
import { FEATURES } from "@/lib/entitlements/features";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { getCoupleNames } from "@/lib/couple/couple-names";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { StepBar } from "@/components/couple/steps/StepBar";
import { StepIntro } from "@/components/couple/steps/StepIntro";
import { listPackagesForDisplay } from "@/lib/entitlements/packages";

// Private area: not indexed, and re-checked on every visit — no payments
// exist yet, so this is a read-only reference page (admin dashboard spec
// §4.4 / E3), not a checkout flow.
export const dynamic = "force-dynamic";

// `co_organizers` is left out: side co-organizers are retired (0226), so there is nothing to add.
const EVENT_FEATURES = FEATURES.filter((f) => f.scope === "event" && f.key !== "co_organizers");

export default async function PackagesPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const [packages, coupleNames, flow] = await Promise.all([
    listPackagesForDisplay(),
    getCoupleNames(eventId),
    getStepFlow(eventId),
  ]);

  return (
    <main>
      <div className="cs-page">
        <CoupleHeader
          coupleNames={coupleNames}
          title="Пакети"
          subtitle="Преглед на достапните пакети и функции"
        />
        <StepIntro n={9} />
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
            gap: 16,
          }}
        >
          {packages.map((pkg) => (
            <section key={pkg.id} className="panel">
              <div className="panel-h">
                <h2 className="panel-t">{pkg.name}</h2>
              </div>
              <div style={{ padding: "8px 14px 14px" }}>
                {pkg.description ? (
                  <p
                    style={{
                      color: "var(--muted)",
                      fontSize: 13.5,
                      margin: "0 0 12px",
                    }}
                  >
                    {pkg.description}
                  </p>
                ) : null}
                <details className="pk-feats">
                  <summary>
                    Што вклучува (
                    {
                      EVENT_FEATURES.filter((f) => pkg.features[f.key].enabled)
                        .length
                    }{" "}
                    од {EVENT_FEATURES.length})
                  </summary>
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {EVENT_FEATURES.map((feature) => {
                      const resolved = pkg.features[feature.key];
                      // Switch features are plain on/off (green/red). A limit
                      // feature that's on is further split: an actual numeric
                      // cap is "limited" (yellow) — distinct from both "off
                      // entirely" (red) and "on with no cap" (green).
                      const variant = !resolved.enabled
                        ? "p-bad"
                        : feature.kind === "limit" && resolved.limit !== null
                          ? "p-warn"
                          : "p-ok";
                      const value = !resolved.enabled
                        ? "Заклучено"
                        : feature.kind === "switch"
                          ? "Вклучено"
                          : resolved.limit === null
                            ? "Неограничено"
                            : String(resolved.limit);
                      return (
                        <li
                          key={feature.key}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 12,
                            padding: "6px 0",
                            borderBottom: "1px solid var(--line)",
                            fontSize: 13,
                          }}
                        >
                          <span>{feature.label}</span>
                          <span className={`pill ${variant}`}>{value}</span>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </div>
            </section>
          ))}
        </div>

        <p style={{ color: "var(--muted)", fontSize: 12.5, marginTop: 20 }}>
          За активирање контактирајте го вашиот ресторан.
        </p>
        <StepBar n={9} flow={flow} />
      </div>
    </main>
  );
}
