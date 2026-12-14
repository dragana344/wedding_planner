import { getVenueLogin } from "@/lib/admin/venue-login-core";
import { VenueLoginEmailForm } from "@/components/admin/VenueLoginEmailForm";
import { PanelUnavailable, panelFailed } from "@/components/admin/VenueStoragePanel";

// The admin venue page's "Најава на локалот" panel: the address the venue
// signs in with, and the admin's two actions on it (change it, send a
// set-password link). Server component — the page mounts it with the id.
export async function VenueLoginEmailPanel({ venueId }: { venueId: string }) {
  const login = await getVenueLogin(venueId).catch(panelFailed("login"));
  if (!login) return <PanelUnavailable title="Најава на локалот" />;
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Најава на локалот</h2>
      </div>
      {login.kind === "none" ? (
        <p className="s1-empty">Овој локал нема најава.</p>
      ) : login.kind === "several" ? (
        <p className="s1-empty">
          Овој локал има {login.count} најави, па не е јасно која ја користи. Промена на е-поштата и линк за нова лозинка се можни само кога
          локалот има една најава.
        </p>
      ) : (
        <VenueLoginEmailForm venueId={venueId} currentEmail={login.email} />
      )}
    </section>
  );
}
