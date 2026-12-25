import { headers } from "next/headers";
import Link from "next/link";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { COUPLE_ACCESS_PHASE_HEADER, COUPLE_DOWNLOADS_HREF } from "@/lib/couple/access";
import { FIRST_STEP_HREF } from "@/lib/couple/step-flow";
import "@/components/couple/steps/steps.css";

export const dynamic = "force-dynamic";

// Each contact line sits on its own row; empty ones are not rendered at all.
const LINE = { display: "block", color: "inherit", overflowWrap: "anywhere" } as const;

// The screen after the last organisation step. A plain read-only page: no nav
// entry, no feature gate, no writes, so it works in the "memories" phase too
// (proxy.ts only requires a valid couple session).
export default async function ThanksPage() {
  const requestHeaders = await headers();
  const eventId = requestHeaders.get("x-couple-event-id")!;
  // After the event the panel is read-only: no step to start, only the memories to keep.
  const memories = requestHeaders.get(COUPLE_ACCESS_PHASE_HEADER) === "memories";
  const client = createServiceRoleClient();
  const { data: event } = await client.from("events").select("couple_names, venue_id").eq("id", eventId).single();
  const { data: venue } = event
    ? await client.from("venues").select("name, address, phone, contact_email, website").eq("id", event.venue_id).single()
    : { data: null };
  const phone = venue?.phone?.trim() || null;
  const address = venue?.address?.trim() || null;
  const email = venue?.contact_email?.trim() || null;
  const website = venue?.website?.trim() || null;
  // Only an https address is ever linked (the database enforces it; checked again so nothing odd becomes a link).
  const websiteHref = website && /^https:\/\//i.test(website) ? website : null;

  return (
    <main>
      <div className="cs-page">
        <CoupleHeader title="Благодарност" subtitle="Ви благодариме" />
        <section className="st-thanks">
          <h1>Вашата приказна, наше задоволство е да бидеме дел од неа!</h1>
          <p>Ви благодариме што ни дозволивте да бидеме дел од вашата приказна!</p>
          <p>Секој голем ден започнува со добра организација, а завршува со спомени и љубов што траат цел живот.</p>
          <p>
            <b>КАДЕ СИ?</b> – Ние се грижиме за деталите, вие уживајте во моментите!
          </p>
          <p className="st-thanks-wish">Честитки!</p>
          {venue ? (
            <div className="st-thanks-venue">
              <b>{venue.name}</b>
              {address ? <span style={{ display: "block" }}>{address}</span> : null}
              {phone ? (
                <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} style={LINE}>
                  {phone}
                </a>
              ) : null}
              {email ? (
                <a href={`mailto:${email}`} style={LINE}>
                  {email}
                </a>
              ) : null}
              {websiteHref ? (
                <a href={websiteHref} target="_blank" rel="noopener noreferrer" style={LINE}>
                  {website}
                </a>
              ) : null}
            </div>
          ) : null}
          <Link href={memories ? COUPLE_DOWNLOADS_HREF : FIRST_STEP_HREF} className="st-btn st-btn-next">
            {memories ? "Преземи сè" : "Започни со чекор 1"}
          </Link>
        </section>
      </div>
    </main>
  );
}
