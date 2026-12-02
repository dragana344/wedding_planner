import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCoupleAccount } from "@/lib/couple/account";
import { AccountClient } from "@/components/couple/AccountClient";

export const dynamic = "force-dynamic";

// Group D 4b: "Сметка" — the login's username and "Смени лозинка".
export default async function AccountPage() {
  const eventId = (await headers()).get("x-couple-event-id")!;
  const token = (await cookies()).get("couple_session")?.value;
  const account = token ? await getCoupleAccount(eventId, token) : null;
  if (!account) redirect("/couple/login");
  return <AccountClient username={account.username} organizerSide={account.organizerSide} />;
}
