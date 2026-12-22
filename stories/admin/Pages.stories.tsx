import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { AdminShell } from "@/components/admin/AdminShell";
import { AdminUsersClient } from "@/components/admin/AdminUsersClient";
import { VendorPartnersClient } from "@/components/admin/VendorPartnersClient";
import { MaintenanceToggle } from "@/components/admin/MaintenanceToggle";
import { CreateVenueForm } from "@/components/admin/CreateVenueForm";
import { CreatePlanForm } from "@/components/admin/CreatePlanForm";
import { CreateAdminTaskForm } from "@/components/admin/AdminTasks";
import { FilterBar } from "@/components/admin/FilterBar";

const meta: Meta = {
  title: "Сопственик/Страни",
  parameters: { nextjs: { navigation: { pathname: "/admin" } } },
  decorators: [(Story) => <AdminShell><Story /></AdminShell>],
};
export default meta;

type Story = StoryObj;

export const Admins: Story = {
  name: "Администратори (/admin/admins)",
  parameters: { nextjs: { navigation: { pathname: "/admin/admins" } } },
  render: () => (
    <div className="wrap">
      <AdminUsersClient
        currentAdminId="a1"
        admins={[
          { id: "a1", email: "filip@kadesi.mk", fullName: "Филип Мицевски", role: "owner", createdAt: "2026-01-10T10:00:00Z", lastSignInAt: "2026-12-19T22:00:00Z", mfaEnabled: true },
          { id: "a2", email: "support@kadesi.mk", fullName: "Поддршка", role: "admin", createdAt: "2026-04-02T10:00:00Z", lastSignInAt: "2026-12-18T14:30:00Z", mfaEnabled: true },
        ] as unknown as Parameters<typeof AdminUsersClient>[0]["admins"]}
      />
    </div>
  ),
};

export const Vendors: Story = {
  name: "Партнери (/admin/vendors)",
  parameters: { nextjs: { navigation: { pathname: "/admin/vendors" } } },
  render: () => (
    <div className="wrap">
      <VendorPartnersClient
        vendors={[
          { id: "v1", name: "Студио Лукс Фото", category: "photo", city: "Скопје", phone: "+389 70 111 222", instagram: "@studiolux", isActive: true, sortOrder: 1 },
          { id: "v2", name: "Бенд Нота", category: "music", city: "Битола", phone: "+389 71 333 444", instagram: "@bendnota", isActive: true, sortOrder: 2 },
        ] as unknown as Parameters<typeof VendorPartnersClient>[0]["vendors"]}
      />
    </div>
  ),
};

export const SystemMaintenance: Story = {
  name: "Систем и одржување (/admin/system)",
  parameters: { nextjs: { navigation: { pathname: "/admin/system" } } },
  render: () => (
    <div className="wrap" style={{ maxWidth: 640 }}>
      <h1 className="t-title" style={{ marginBottom: 16 }}>Систем</h1>
      <MaintenanceToggle enabled={false} />
    </div>
  ),
};

export const SystemMaintenanceOn: Story = {
  name: "Систем — одржување вклучено",
  parameters: { nextjs: { navigation: { pathname: "/admin/system" } } },
  render: () => (
    <div className="wrap" style={{ maxWidth: 640 }}>
      <h1 className="t-title" style={{ marginBottom: 16 }}>Систем</h1>
      <MaintenanceToggle enabled={true} />
    </div>
  ),
};

export const NewVenueForm: Story = {
  name: "Нов локал форма (/admin/venues)",
  parameters: { nextjs: { navigation: { pathname: "/admin/venues" } } },
  render: () => (
    <div className="wrap" style={{ maxWidth: 680 }}>
      <CreateVenueForm
        plans={[
          { id: "pl1", name: "START" },
          { id: "pl2", name: "PREMIUM" },
        ] as unknown as Parameters<typeof CreateVenueForm>[0]["plans"]}
      />
    </div>
  ),
};

export const NewPlanForm: Story = {
  name: "Нов пакет форма (/admin/plans)",
  parameters: { nextjs: { navigation: { pathname: "/admin/plans" } } },
  render: () => (
    <div className="wrap" style={{ maxWidth: 680 }}>
      <CreatePlanForm />
    </div>
  ),
};

export const AdminTaskForm: Story = {
  name: "Нова задача форма (/admin/support)",
  parameters: { nextjs: { navigation: { pathname: "/admin/support" } } },
  render: () => (
    <div className="wrap" style={{ maxWidth: 680 }}>
      <CreateAdminTaskForm
        admins={[
          { id: "a1", email: "filip@kadesi.mk", fullName: "Филип Мицевски" },
        ] as unknown as Parameters<typeof CreateAdminTaskForm>[0]["admins"]}
      />
    </div>
  ),
};

export const FilterBarStory: Story = {
  name: "Филтер лента (/admin/events, /audit)",
  render: () => (
    <div className="wrap">
      <FilterBar activeCount={1}>
        <form className="bar au-bar" aria-label="Филтер на дневникот">
          <input className="fld" name="action" defaultValue="admin_pricing_card_updated" aria-label="Акција" />
          <select className="fld" name="actor" aria-label="Актер">
            <option value="">Сите актери</option>
            <option value="admin">админ</option>
          </select>
          <label className="fbar-date">
            <span>Од</span>
            <input type="date" className="fld" name="from" aria-label="Од датум" />
          </label>
          <button className="btn btn-ghost" type="button">
            Филтрирај
          </button>
        </form>
      </FilterBar>
    </div>
  ),
};
