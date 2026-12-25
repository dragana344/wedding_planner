import { requireAdmin } from "@/lib/admin/guard";
import { getAdminBadgeCounts } from "@/lib/admin/queries";
import { AdminShell } from "@/components/admin/AdminShell";
import "../mobile-admin.css";
import "@/app/tablet.css";
import "@/app/phone.css";
import "@/app/panel-top.css";
import "@/app/side-menu.css";

export const dynamic = "force-dynamic";

export default async function AdminPanelLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAdmin({ page: true });
  // A failed count must never take the whole panel down: no badges instead.
  const badges = await getAdminBadgeCounts(ctx.adminUserId).catch(() => undefined);
  return <AdminShell badges={badges}>{children}</AdminShell>;
}
