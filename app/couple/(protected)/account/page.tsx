import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCoupleAccount } from "@/lib/couple/account";
import { listOrganizers } from "@/lib/couple/organizers";
import { getEventSummary } from "@/lib/couple/dashboard";
import { AccountClient } from "@/components/couple/AccountClient";
import { ThemePicker } from "@/components/couple/theme/ThemePicker";
import { getEventThemeId } from "@/lib/couple/event-theme-server";

export const dynamic = "force-dynamic";

// Group D 4b: "Сметка" — the login's username and "Смени лозинка".
export default async function AccountPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const token = (await cookies()).get("couple_session")?.value;
  const account = token ? await getCoupleAccount(eventId, token) : null;
  if (!account) redirect("/couple/login");
  const [organizers, summary, themeId] = await Promise.all([
    listOrganizers(eventId),
    getEventSummary(eventId),
    getEventThemeId(eventId).catch(() => null),
  ]);
  return (
    <>
      <AccountClient
        username={account.username}
        access={account.access}
        organizerId={account.organizerId}
        fullName={account.fullName}
        email={account.email}
        phone={account.phone}
        organizers={organizers}
        eventType={summary.event_type}
      />
      <div className="cs-page" style={{ paddingTop: 0 }}>
        <ThemePicker eventType={summary.event_type} savedThemeId={themeId} />
      </div>
    </>
  );
}
