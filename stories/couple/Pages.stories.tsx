import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { CoupleShell } from "@/components/couple/shell/CoupleShell";
import { CoupleHeader } from "@/components/couple/CoupleHeader";
import { EventHeroCard } from "@/components/couple/EventHeroCard";
import { ChecklistClient } from "@/components/couple/ChecklistClient";
import { AccountClient } from "@/components/couple/AccountClient";
import { NotesClient } from "@/components/couple/NotesClient";
import { CoupleNotificationsList } from "@/components/couple/CoupleNotificationsList";
import { EventMenusView } from "@/components/couple/EventMenusView";
import { GreetingsClient } from "@/components/couple/GreetingsClient";
import { SupportTicketPanel } from "@/components/support/SupportTicketPanel";
import { EVENT_ID } from "../fixtures";

const meta: Meta = {
  title: "Пар/Страни",
  parameters: { nextjs: { navigation: { pathname: "/couple" } } },
  decorators: [
    (Story) => (
      <CoupleShell coupleNames="Ана & Марко" eventDate="2026-12-20" rooms={[{ id: "r1", name: "Голема сала" }]}>
        <div className="wrap cs-page">
          <Story />
        </div>
      </CoupleShell>
    ),
  ],
};
export default meta;

type Story = StoryObj;

export const Home: Story = {
  name: "Почетна (/couple)",
  render: () => (
    <div className="wrap">
      <EventHeroCard
        coupleNames="Ана & Марко"
        eventDate="2026-12-20"
        startIso="2026-12-20T17:00:00Z"
        endIso="2026-12-21T01:00:00Z"
        startTime="18:00"
        endTime="02:00"
        venueName="Ресторан Панорама"
        guestCount={210}
        confirmed={{ people: 164, children: 14 }}
      />
    </div>
  ),
};

export const Checklist: Story = {
  name: "Листа со задачи (/couple/checklist)",
  parameters: { nextjs: { navigation: { pathname: "/couple/checklist" } } },
  render: () => (
    <ChecklistClient
      initialItems={[
        { id: "c1", event_id: EVENT_ID, title: "Потврди список на гости", due_date: "2026-12-10", is_done: true, created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z", subtasks: [] },
        { id: "c2", event_id: EVENT_ID, title: "Финализирај распоред на маси", due_date: "2026-12-15", is_done: false, created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z", subtasks: [] },
        { id: "c3", event_id: EVENT_ID, title: "Прати мени броеви до локалот", due_date: "2026-12-16", is_done: false, created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z", subtasks: [] },
      ]}
      initialStats={{ total: 3, open: 2, done: 1, overdue: 0 }}
    />
  ),
};

export const Account: Story = {
  name: "Сметка (/couple/account)",
  parameters: { nextjs: { navigation: { pathname: "/couple/account" } } },
  render: () => (
    <AccountClient
      username="ana.marko"
      access="main"
      fullName="Ана Стојанова"
      email="ana@primer.mk"
      phone="+389 70 123 456"
      organizers={[]}
      eventType="wedding"
    />
  ),
};

export const Notes: Story = {
  name: "Белешки (/couple/notes)",
  parameters: { nextjs: { navigation: { pathname: "/couple/notes" } } },
  render: () => (
    <NotesClient
      initialNotes={[
        { id: "n1", event_id: EVENT_ID, title: "Песна за прв танц", content: "Светилникот — Владо Јаневски (почеток 19:30).", category: "music", is_pinned: true, created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-01T10:00:00Z" },
        { id: "n2", event_id: EVENT_ID, title: "Фотограф", content: "Да дојде 1 час пред почетокот за детали на салата.", category: "general", is_pinned: false, created_at: "2026-10-05T10:00:00Z", updated_at: "2026-10-05T10:00:00Z" },
      ] as unknown as Parameters<typeof NotesClient>[0]["initialNotes"]}
    />
  ),
};

export const Notifications: Story = {
  name: "Известувања (/couple/notifications)",
  parameters: { nextjs: { navigation: { pathname: "/couple/notifications" } } },
  render: () => (
    <div className="wrap">
      <CoupleHeader title="Известувања" subtitle="Последни промени околу вашиот настан" />
      <CoupleNotificationsList
        active={null}
        items={[
          { id: "cn1", at: "2026-12-19T14:30:00Z", color: "green", title: "Потврда од гостин", detail: "Елена Петровска потврди за 2 лица.", unseen: true, href: "/couple/guests" },
          { id: "cn2", at: "2026-12-18T11:10:00Z", color: "yellow", title: "Ажурирано мени", detail: "Локалот ја потврди вегетаријанската опција.", unseen: false, href: "/couple/menu" },
        ] as unknown as Parameters<typeof CoupleNotificationsList>[0]["items"]}
      />
    </div>
  ),
};

export const Menu: Story = {
  name: "Мени (/couple/menu)",
  parameters: { nextjs: { navigation: { pathname: "/couple/menu" } } },
  render: () => (
    <div className="wrap">
      <CoupleHeader title="Мени" subtitle="Избраното мени за вашиот настан" />
      <EventMenusView
        menus={[
          {
            id: "m-1",
            name: "Класично мени",
            isCustom: false,
            dishes: [
              { id: "i1", name: "Мезе табла", course: "starter", description: "Домашни сирења и пршута", isVegetarian: false, isVegan: false, allergens: [] },
              { id: "i2", name: "Телешки медаљони", course: "main", description: "Со сос од печурки", isVegetarian: false, isVegan: false, allergens: [] },
              { id: "i3", name: "Свадбена торта", course: "dessert", description: "Чоколадо и малина", isVegetarian: true, isVegan: false, allergens: ["Глутен", "Млеко"] },
            ],
          },
        ] as unknown as Parameters<typeof EventMenusView>[0]["menus"]}
        totals={[{ id: "m-1", count: 164 }]}
      />
    </div>
  ),
};

export const Greetings: Story = {
  name: "Честитки (/couple/greetings)",
  parameters: { nextjs: { navigation: { pathname: "/couple/greetings" } } },
  render: () => (
    <div className="wrap">
      <CoupleHeader title="Честитки" subtitle="Пораки од вашите гости" />
      <GreetingsClient
        initialGreetings={[
          { id: "g1", guestId: null, firstName: "Елена", lastName: "Петровска", message: "Нека ви е вечна љубовта и секој ден да ви биде полн со радост!", videoUrl: null, hidden: false, createdAt: "2026-12-18T19:00:00Z" },
          { id: "g2", guestId: null, firstName: "Семејство", lastName: "Трајковски", message: "Честитки од срце! Се гледаме во сабота.", videoUrl: null, hidden: false, createdAt: "2026-12-19T12:15:00Z" },
        ]}
      />
    </div>
  ),
};

export const Support: Story = {
  name: "Поддршка (/couple/support)",
  parameters: { nextjs: { navigation: { pathname: "/couple/support" } } },
  render: () => (
    <div className="wrap">
      <CoupleHeader title="Поддршка" subtitle="Испратете прашање до тимот" />
      <SupportTicketPanel
        endpoint="/api/couple/support"
        requester="couple"
        initialTickets={[
          {
            id: "tk1",
            venueId: "v-1",
            eventId: EVENT_ID,
            submittedBy: "couple",
            name: "Ана Стојанова",
            problem: "Прашање за детско мени",
            description: "Дали може да додадеме уште 3 детски порции?",
            status: "new",
            routedTo: "venue",
            requesterUnread: false,
            lastMessageAt: "2026-12-17T10:00:00Z",
            resolvedAt: null,
            createdAt: "2026-12-17T10:00:00Z",
          },
        ]}
      />
    </div>
  ),
};
