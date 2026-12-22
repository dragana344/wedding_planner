import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { PanelShell } from "@/components/venue/shell/PanelShell";
import { DashboardClient } from "@/components/venue/dashboard/DashboardClient";
import { EventsClient } from "@/components/venue/dashboard/EventsClient";
import { WeekCalendarClient } from "@/components/venue/dashboard/WeekCalendarClient";
import { ReservationsClient } from "@/components/venue/dashboard/ReservationsClient";
import { ClientsClient } from "@/components/venue/dashboard/ClientsClient";
import { MenusClient } from "@/components/venue/dashboard/MenusClient";
import { TablesClient } from "@/components/venue/dashboard/TablesClient";
import { ReportsClient } from "@/components/venue/dashboard/ReportsClient";
import { SettingsClient } from "@/components/venue/dashboard/SettingsClient";
import { NewEventWizard } from "@/components/venue/events/NewEventWizard";
import { TermsAcceptance } from "@/components/venue/onboarding/TermsAcceptance";
import { VenueOwnTickets } from "@/components/support/VenueOwnTickets";
import { buildReport } from "@/lib/venue/reports";
import type { EventDetail } from "@/lib/venue/events";
import type { RoomWithSeatTotal } from "@/lib/venue/rooms";
import type { MenuItem, MenuTemplate } from "@/lib/venue/menus";
import { EVENT_ID, VENUE_ID } from "../fixtures";

const ROOMS: RoomWithSeatTotal[] = [
  { id: "room-1", venue_id: VENUE_ID, name: "Голема сала", width_cm: 2400, height_cm: 1600, tableTypeCount: 2, seatTotal: 280 },
  { id: "room-2", venue_id: VENUE_ID, name: "Тераса", width_cm: 1800, height_cm: 1200, tableTypeCount: 1, seatTotal: 100 },
];

const MENU_ITEMS: MenuItem[] = [
  { id: "m1", venue_id: VENUE_ID, name: "Мезе табла Панорама", course: "starter", tiers: [], price: 450, is_vegetarian: false, is_vegan: false, allergen_tags: [], photo_path: null },
  { id: "m2", venue_id: VENUE_ID, name: "Телешки медаљони", course: "main", tiers: [], price: 1250, is_vegetarian: false, is_vegan: false, allergen_tags: [], photo_path: null },
  { id: "m3", venue_id: VENUE_ID, name: "Ризото со печурки", course: "main", tiers: [], price: 780, is_vegetarian: true, is_vegan: false, allergen_tags: ["Млеко"], photo_path: null },
  { id: "m4", venue_id: VENUE_ID, name: "Свадбена торта", course: "dessert", tiers: [], price: 280, is_vegetarian: true, is_vegan: false, allergen_tags: ["Глутен", "Јајца", "Млеко"], photo_path: null },
];

const MENU_TEMPLATES: (MenuTemplate & { items: MenuItem[] })[] = [
  { id: "t1", venue_id: VENUE_ID, name: "Класично мени", description: "Предјадење, главно и десерт", price_per_guest: 1980, is_archived: false, sort_order: 1, created_at: "2026-01-01T00:00:00Z", items: MENU_ITEMS } as MenuTemplate & { items: MenuItem[] },
];

const EVENTS: EventDetail[] = [
  {
    id: EVENT_ID,
    couple_names: "Ана & Марко",
    event_date: "2026-12-20",
    start_time: "18:00",
    end_time: "02:00",
    event_type: "wedding",
    status: "confirmed",
    guest_count_estimate: 210,
    room_ids: ["room-1"],
    menus: [
      {
        id: "t1",
        name: "Класично мени",
        isCustom: false,
        items: MENU_ITEMS.map((m) => ({ id: m.id, name: m.name, course: m.course, photo_path: null })),
      },
    ],
    hasShowcasePhotos: false,
    seatedCount: 164,
    contact_email: "ana@primer.mk",
    contact_email_2: null,
    contact_phone: "+389 70 123 456",
    total_price: 415800,
    deposit_paid: 80000,
    amount_paid: 150000,
    unseenSections: [],
    menuNumbers: { latest: null, previous: null },
    seating_self_edit_enabled: null,
    seating_mode: "full",
    created_at: "2026-09-01T10:00:00Z",
  },
  {
    id: "ev-2",
    couple_names: "Ивана & Петар",
    event_date: "2026-12-22",
    start_time: "13:00",
    end_time: "18:00",
    event_type: "baptism",
    status: "preparation",
    guest_count_estimate: 65,
    room_ids: ["room-2"],
    menus: [],
    hasShowcasePhotos: false,
    seatedCount: 40,
    contact_email: "ivana@primer.mk",
    contact_email_2: null,
    contact_phone: "+389 71 222 333",
    total_price: 128700,
    deposit_paid: 30000,
    amount_paid: 30000,
    unseenSections: [],
    menuNumbers: { latest: null, previous: null },
    seating_self_edit_enabled: null,
    seating_mode: "full",
    created_at: "2026-10-02T10:00:00Z",
  },
];

const REPORT = buildReport(
  [
    { id: EVENT_ID, event_date: "2026-10-12", event_type: "wedding", status: "confirmed", room_ids: ["room-1"], total_price: 415800, paid: 250000, guests: 210, guests_source: "numbers", guests_estimated: 0, deleted: false },
    { id: "ev-2", event_date: "2026-11-05", event_type: "baptism", status: "confirmed", room_ids: ["room-2"], total_price: 128700, paid: 128700, guests: 65, guests_source: "confirmed", guests_estimated: 0, deleted: false },
    { id: "ev-3", event_date: "2026-11-21", event_type: "birthday", status: "cancelled", room_ids: ["room-2"], total_price: 90000, paid: 20000, guests: 45, guests_source: "estimate", guests_estimated: 45, deleted: false },
  ],
  ROOMS.map((r) => ({ id: r.id, name: r.name, seatTotal: r.seatTotal })),
  {},
);

const meta: Meta = {
  title: "Локал/Страни",
  parameters: { nextjs: { navigation: { pathname: "/venue" } } },
  decorators: [(Story) => <PanelShell venueName="Ресторан Панорама"><Story /></PanelShell>],
};
export default meta;

type Story = StoryObj;

export const Dashboard: Story = {
  name: "Контролна табла (/venue)",
  render: () => (
    <DashboardClient
      today="2026-12-20"
      rooms={ROOMS}
      roomLayouts={{
        "room-1": { fixedElements: [], layoutElements: [], tableTypes: [] },
        "room-2": { fixedElements: [], layoutElements: [], tableTypes: [] },
      }}
      menuTemplates={MENU_TEMPLATES.map((t) => ({ ...t, itemCount: t.items.length })) as unknown as Parameters<typeof DashboardClient>[0]["menuTemplates"]}
      todayEvents={[EVENTS[0]]}
      todayReservations={[]}
      upcomingEvents={EVENTS}
      weekCounts={[
        { iso: "2026-12-20", count: 1 },
        { iso: "2026-12-21", count: 0 },
        { iso: "2026-12-22", count: 1 },
        { iso: "2026-12-23", count: 0 },
        { iso: "2026-12-24", count: 2 },
        { iso: "2026-12-25", count: 0 },
        { iso: "2026-12-26", count: 1 },
      ]}
      monthEventDays={{ 20: [["room-1"]], 22: [["room-2"]] }}
      monthLabel="Декември 2026"
      nextMonthEventDays={{ 5: [["room-1"]] }}
      nextMonthLabel="Јануари 2027"
      stats={{
        todayCount: 1,
        todayGuests: 210,
        peakGuests: 210,
        inPreparation: 1,
        completedToday: 0,
        upcomingCount: 2,
        totalCapacity: 380,
      }}
    />
  ),
};

export const Events: Story = {
  name: "Настани (/venue/events)",
  parameters: { nextjs: { navigation: { pathname: "/venue/events" } } },
  render: () => (
    <EventsClient
      venueId={VENUE_ID}
      initialEvents={EVENTS}
      initialCounts={{
        total: 7,
        upcoming_list: 2,
        today_list: 1,
        week_list: 2,
        month_list: 2,
        past_list: 5,
        after_today: 1,
        upcoming_active: 2,
        today_active: 1,
        month_active: 2,
        guests_active: 275,
      }}
      rooms={ROOMS}
      menuTemplates={MENU_TEMPLATES}
      initialFilter="upcoming"
    />
  ),
};

export const NewEvent: Story = {
  name: "Нов настан (/venue/events/new)",
  parameters: { nextjs: { navigation: { pathname: "/venue/events/new" } } },
  render: () => (
    <div className="wrap">
      <NewEventWizard venueId={VENUE_ID} rooms={ROOMS} menuTemplates={MENU_TEMPLATES} onCreated={() => {}} />
    </div>
  ),
};

export const Calendar: Story = {
  name: "Календар (/venue/calendar)",
  parameters: { nextjs: { navigation: { pathname: "/venue/calendar" } } },
  render: () => (
    <WeekCalendarClient
      rooms={ROOMS}
      events={EVENTS}
      upcoming={EVENTS}
      totalCapacity={380}
    />
  ),
};

export const Reservations: Story = {
  name: "Резервации (/venue/reservations)",
  parameters: { nextjs: { navigation: { pathname: "/venue/reservations" } } },
  render: () => (
    <ReservationsClient
      venueId={VENUE_ID}
      initialCounts={{ total: 8, reserved: 5, seated: 3 } as unknown as Parameters<typeof ReservationsClient>[0]["initialCounts"]}
      rooms={ROOMS}
    />
  ),
};

export const Clients: Story = {
  name: "Клиенти (/venue/clients)",
  parameters: { nextjs: { navigation: { pathname: "/venue/clients" } } },
  render: () => <ClientsClient />,
};

export const Menus: Story = {
  name: "Менија и пакети (/venue/menus)",
  parameters: { nextjs: { navigation: { pathname: "/venue/menus" } } },
  render: () => (
    <MenusClient
      venueId={VENUE_ID}
      initialItems={MENU_ITEMS}
      initialTemplates={MENU_TEMPLATES}
      initialCustomMenus={[]}
    />
  ),
};

export const Tables: Story = {
  name: "Сали и маси (/venue/tables)",
  parameters: { nextjs: { navigation: { pathname: "/venue/tables" } } },
  render: () => <TablesClient venueId={VENUE_ID} initialRooms={ROOMS} />,
};

export const Reports: Story = {
  name: "Извештаи (/venue/reports)",
  parameters: { nextjs: { navigation: { pathname: "/venue/reports" } } },
  render: () => (
    <ReportsClient
      initialReport={REPORT}
      rooms={ROOMS.map((r) => ({ id: r.id, name: r.name }))}
      filters={{}}
    />
  ),
};

export const Settings: Story = {
  name: "Поставки (/venue/settings)",
  parameters: { nextjs: { navigation: { pathname: "/venue/settings" } } },
  render: () => <SettingsClient />,
};

export const Support: Story = {
  name: "Поддршка (/venue/support)",
  parameters: { nextjs: { navigation: { pathname: "/venue/support" } } },
  render: () => (
    <div className="wrap">
      <VenueOwnTickets openTickets={[]} />
    </div>
  ),
};

export const Terms: Story = {
  name: "Услови за користење (/venue/terms)",
  parameters: { nextjs: { navigation: { pathname: "/venue/terms" } }, layout: "fullscreen" },
  render: () => <TermsAcceptance venueName="Ресторан Панорама" ownerName="Марко Николовски" />,
};
