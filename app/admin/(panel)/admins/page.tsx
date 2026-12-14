import { requireAdmin } from "@/lib/admin/guard";
import { listAdminUsers } from "@/lib/admin/admin-users-core";
import { AdminUsersClient } from "@/components/admin/AdminUsersClient";

export const dynamic = "force-dynamic";

// "Администратори": who can open this panel, adding one and removing one
// (lib/admin/admin-users-core.ts).
export default async function AdminsPage() {
  await requireAdmin({ page: true });
  const ctx = await requireAdmin();
  const admins = await listAdminUsers();
  return (
    <div className="wrap">
      <AdminUsersClient admins={admins} currentAdminId={ctx.adminUserId} />
    </div>
  );
}
