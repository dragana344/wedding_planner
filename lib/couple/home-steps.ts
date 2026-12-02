// Почетна: the numbered organisation steps, in the same order and with the
// same numbers as the sidebar (components/couple/shell/nav.ts). Pure, so it
// is unit-tested without a database.
//
// Each step ticks itself from the event's own data. Album, Честитки and
// Преземи сè depend on the guests or are always available, so they show a
// count but are never "done" and do not count towards the progress.
import type { FeatureKey } from "@/lib/entitlements/features";

export interface HomeStepsInput {
  agendaCount: number;
  hasMenu: boolean;
  hasInvitation: boolean;
  guestTotal: number;
  /** People who confirmed (guestStats.totalAttending). */
  confirmedPeople: number;
  /** The event's rooms; a mini-event passes none (no seating step). */
  rooms: { id: string; name: string }[];
  /** Ids of the rooms whose seating plan the couple confirmed. */
  confirmedRoomIds: string[];
  budgetEstimated: number;
  checklist: { total: number; open: number };
  photoCount: number;
  greetingCount: number;
  lockedFeatures: FeatureKey[];
}

export interface HomeStep {
  key: string;
  /** 1-based, as in the sidebar. */
  n: number;
  title: string;
  status: string;
  href: string;
  icon: string;
  /** null: shown with a count, not part of the progress. */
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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function buildHomeSteps(input: HomeStepsInput): HomeSteps {
  const isLocked = (f?: FeatureKey) => Boolean(f && input.lockedFeatures.includes(f));
  const confirmed = new Set(input.confirmedRoomIds);

  const raw: (Omit<HomeStep, "n" | "locked"> & { feature?: FeatureKey })[] = [
    {
      key: "agenda",
      feature: "agenda",
      title: "Агенда",
      icon: "cal-dot",
      href: "/couple/agenda",
      done: input.agendaCount > 0,
      status: input.agendaCount > 0 ? plural(input.agendaCount, "ставка", "ставки") : "Додајте ги моментите од денот",
    },
    {
      key: "menu",
      title: "Мени",
      icon: "menu",
      href: "/couple/menu",
      done: input.hasMenu,
      status: input.hasMenu ? "Менито е избрано" : "Изберете мени од понудата на локалот",
    },
    {
      key: "invitation",
      feature: "invitation",
      title: "Покана",
      icon: "heart",
      href: "/couple/invitation",
      done: input.hasInvitation,
      status: input.hasInvitation ? "Поканата е готова" : "Направете покана и линк за гостите",
    },
    {
      key: "guests",
      title: "Гости",
      icon: "users",
      href: "/couple/guests",
      done: input.guestTotal > 0,
      status:
        input.guestTotal > 0
          ? `${plural(input.guestTotal, "гостин", "гости")} на листата, ${input.confirmedPeople} потврдени`
          : "Внесете ги гостите",
    },
    ...input.rooms.map((room) => ({
      key: `seating-${room.id}`,
      feature: "seating" as const,
      title: input.rooms.length > 1 ? `Распоред — ${room.name}` : "Распоред",
      icon: "tables",
      href: `/couple/seating/${room.id}`,
      done: confirmed.has(room.id),
      status: confirmed.has(room.id) ? "Распоредот е потврден" : "Распоредете ги гостите по маси",
    })),
    {
      key: "budget",
      feature: "budget",
      title: "Буџет",
      icon: "chart",
      href: "/couple/budget",
      done: input.budgetEstimated > 0,
      status: input.budgetEstimated > 0 ? "Буџетот е внесен" : "Внесете ги трошоците",
    },
    {
      key: "checklist",
      feature: "checklist",
      title: "Чеклиста",
      icon: "check",
      href: "/couple/checklist",
      done: input.checklist.total > 0 && input.checklist.open === 0,
      status:
        input.checklist.total === 0
          ? "Нема задачи"
          : input.checklist.open === 0
            ? "Сè е завршено"
            : `${input.checklist.open} отворени`,
    },
    {
      key: "album",
      feature: "photo_album",
      title: "Албум",
      icon: "photo",
      href: "/couple/album",
      done: null,
      status: input.photoCount > 0 ? plural(input.photoCount, "фотографија", "фотографии") : "Фотографиите од гостите ќе бидат тука",
    },
    {
      key: "greetings",
      feature: "guest_greetings",
      title: "Честитки",
      icon: "gift",
      href: "/couple/greetings",
      done: null,
      status: input.greetingCount > 0 ? plural(input.greetingCount, "честитка", "честитки") : "Честитките од гостите ќе бидат тука",
    },
    {
      key: "download",
      title: "Преземи сè",
      icon: "book",
      href: "/couple/download",
      done: null,
      status: "Книга, табели и фотографии",
    },
  ];

  const steps: HomeStep[] = raw.map(({ feature, ...s }, i) => ({ ...s, n: i + 1, locked: isLocked(feature) }));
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
