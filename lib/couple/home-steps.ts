// Почетна: the ten organisation steps, in the order and with the numbers of
// the approved design (the same numbers as the sidebar,
// components/couple/shell/nav.ts). Pure, so it is unit-tested without a
// database.
//
// Each step ticks itself from the event's own data. Видео-честитки,
// Фотографии and Пакети depend on the guests or the plan, so they show a
// count or a link but are never "done" and do not count towards the progress.
import type { FeatureKey } from "@/lib/entitlements/features";

export interface HomeStepsInput {
  agendaCount: number;
  hasInvitation: boolean;
  /** Co-organizers are for weddings only. */
  isWedding: boolean;
  coOrganizerCount: number;
  guestTotal: number;
  invitationsSent: number;
  /** People who confirmed (guestStats.totalAttending). */
  confirmedPeople: number;
  /** Guests with no final answer yet. */
  pendingGuests: number;
  /** The event's rooms; a mini-event passes none (step 4 then opens Гости). */
  rooms: { id: string; name: string }[];
  /** Ids of the rooms whose seating plan the couple confirmed. */
  confirmedRoomIds: string[];
  /** The RSVP reminder is scheduled or already sent. */
  reminderSet: boolean;
  checklist: { total: number; open: number };
  photoCount: number;
  greetingCount: number;
  lockedFeatures: FeatureKey[];
}

export interface HomeStep {
  key: string;
  /** 1–10, as in the sidebar. */
  n: number;
  title: string;
  status: string;
  href: string;
  icon: string;
  /** null: shown with a count or a link, not part of the progress. */
  done: boolean | null;
  locked: boolean;
}

export interface HomeSteps {
  steps: HomeStep[];
  doneCount: number;
  /** Steps that count towards the progress (done is not null, not locked). */
  countedTotal: number;
  percent: number;
}

/** Where step 4 leads: the first room still to confirm, else the first room, else Гости. */
export function seatingStepHref(rooms: { id: string }[], confirmedRoomIds: string[]): string {
  const open = rooms.find((r) => !confirmedRoomIds.includes(r.id)) ?? rooms[0];
  return open ? `/couple/seating/${open.id}` : "/couple/guests";
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function buildHomeSteps(input: HomeStepsInput): HomeSteps {
  const isLocked = (f?: FeatureKey) => Boolean(f && input.lockedFeatures.includes(f));
  const confirmedRooms = input.rooms.filter((r) => input.confirmedRoomIds.includes(r.id)).length;
  const seatingDone = input.rooms.length > 0 && confirmedRooms === input.rooms.length;
  const sentAll = input.guestTotal > 0 && input.invitationsSent >= input.guestTotal;

  const raw: (Omit<HomeStep, "locked"> & { feature?: FeatureKey })[] = [
    {
      n: 1,
      key: "agenda",
      feature: "agenda",
      title: "Креирање на агенда",
      icon: "cal-dot",
      href: "/couple/agenda",
      done: input.agendaCount > 0,
      status: input.agendaCount > 0 ? plural(input.agendaCount, "ставка", "ставки") : "Додајте ги моментите од денот",
    },
    {
      n: 2,
      key: "invitation",
      feature: "invitation",
      title: "Креирање на покана",
      icon: "heart",
      href: "/couple/invitation",
      done: input.hasInvitation,
      status: input.hasInvitation ? "Поканата е готова" : "Направете покана и линк за гостите",
    },
    {
      n: 3,
      key: "co-organizers",
      feature: "co_organizers",
      title: "Додавање ко-организатори",
      icon: "users",
      href: "/couple/guests#co-organizers",
      done: input.isWedding ? input.coOrganizerCount > 0 : null,
      status: !input.isWedding
        ? "Само за свадби"
        : input.coOrganizerCount > 0
          ? plural(input.coOrganizerCount, "ко-организатор", "ко-организатори")
          : "Најава за секоја страна од семејството",
    },
    {
      n: 4,
      key: "seating",
      feature: input.rooms.length > 0 ? "seating" : undefined,
      title: "Гости по маси, седишта и испраќање покани",
      icon: "tables",
      href: seatingStepHref(input.rooms, input.confirmedRoomIds),
      done: input.rooms.length > 0 ? seatingDone && sentAll : sentAll,
      status:
        input.guestTotal === 0
          ? "Прво внесете ги гостите"
          : `Пратени покани: ${input.invitationsSent} од ${input.guestTotal}` +
            (input.rooms.length > 0 ? (seatingDone ? ", распоредот е потврден" : ", распоредот не е потврден") : ""),
    },
    {
      n: 5,
      key: "reminder",
      feature: "reminders",
      title: "Потсетник за потврда на присуство",
      icon: "bell",
      href: "/couple/guests#reminder",
      done: input.reminderSet,
      status: input.reminderSet ? "Потсетникот е закажан" : "Закажете потсетник за гостите",
    },
    {
      n: 6,
      key: "guests",
      title: "Следење на потврдите и евиденција на гостите",
      icon: "check",
      href: "/couple/guests",
      done: input.guestTotal > 0,
      status:
        input.guestTotal > 0
          ? `${input.confirmedPeople} потврдени, ${input.pendingGuests} без одговор`
          : "Внесете ги гостите",
    },
    {
      n: 7,
      key: "greetings",
      feature: "guest_greetings",
      title: "Видео-честитки од гостите",
      icon: "gift",
      href: "/couple/greetings",
      done: null,
      status: input.greetingCount > 0 ? plural(input.greetingCount, "честитка", "честитки") : "Честитките од гостите ќе бидат тука",
    },
    {
      n: 8,
      key: "album",
      feature: "photo_album",
      title: "Фотографии од гостите",
      icon: "photo",
      href: "/couple/album",
      done: null,
      status: input.photoCount > 0 ? plural(input.photoCount, "фотографија", "фотографии") : "Фотографиите од гостите ќе бидат тука",
    },
    {
      n: 9,
      key: "planner",
      feature: "checklist",
      title: "Дигитален детален планер",
      icon: "note",
      href: "/couple/checklist",
      done: input.checklist.total > 0 && input.checklist.open === 0,
      status:
        input.checklist.total === 0
          ? "Нема задачи"
          : input.checklist.open === 0
            ? "Сè е завршено"
            : `${input.checklist.open} отворени задачи`,
    },
    {
      n: 10,
      key: "packages",
      title: "Активирање на дополнителни пакети",
      icon: "case",
      href: "/couple/packages",
      done: null,
      status: "Повеќе простор и функции",
    },
  ];

  const steps: HomeStep[] = raw.map(({ feature, ...s }) => ({ ...s, locked: isLocked(feature) }));
  const counted = steps.filter((s) => s.done !== null && !s.locked);
  const doneCount = counted.filter((s) => s.done).length;
  const countedTotal = counted.length;
  return {
    steps,
    doneCount,
    countedTotal,
    percent: countedTotal === 0 ? 0 : Math.round((doneCount / countedTotal) * 100),
  };
}
