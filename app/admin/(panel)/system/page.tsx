import { requireAdmin } from "@/lib/admin/guard";
import { getMaintenanceState } from "@/lib/admin/queries";
import { MaintenanceToggle } from "@/components/admin/MaintenanceToggle";

export const dynamic = "force-dynamic";

export default async function SystemPage() {
  await requireAdmin({ page: true });
  const envMaintenance = process.env.MAINTENANCE_MODE === "1";
  const release = process.env.RELEASE_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "dev";

  // Direct, uncached read (Minor 3) — proxy.ts's own copy of the flag can
  // lag up to 30s behind this; showing anything else here (a stale value,
  // or a silent "off" on a failed read) would be actively misleading on a
  // diagnostic page whose whole job is to say what the flag actually is.
  let state: Awaited<ReturnType<typeof getMaintenanceState>> | null = null;
  let loadFailed = false;
  try {
    state = await getMaintenanceState();
  } catch {
    loadFailed = true;
  }

  return (
    <div className="wrap">
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Одржување</h2>
        </div>
        <div className="panel-b">
          {loadFailed || !state ? (
            <p className="auth-error">Читањето на состојбата од базата не успеа. Освежете ја страницата.</p>
          ) : (
            <>
              <p className="sys-state">
                <span className={`pill ${state.maintenanceMode || envMaintenance ? "p-warn" : "p-ok"}`}>
                  {state.maintenanceMode || envMaintenance ? "Вклучено" : "Исклучено"}
                </span>
                {envMaintenance ? <span>Вклучено е од серверот (MAINTENANCE_MODE), па копчето подолу не го менува.</span> : null}
              </p>
              <p className="muted" style={{ margin: "0 0 12px" }}>
                Кога е вклучено, сите локали, парови и гости ја гледаат страницата за одржување наместо платформата; админ панелот не е засегнат.
                Промената важи за најмногу 30 секунди.
              </p>
              <MaintenanceToggle enabled={state.maintenanceMode} />
            </>
          )}
        </div>
      </section>

      <p className="muted">Верзија: {release}</p>
    </div>
  );
}
