// The guided flow through the nine organisation steps: the order, where each
// step lives, the short instruction shown at the top of each step page, and
// the previous / next step for the "ВРАТИ НАЗАД" / "ПОНАТАМУ" bar.
// Pure (no database), so it is unit-tested. The numbers and hrefs are the
// same as on Почетна (lib/couple/home-steps.ts) and in the sidebar
// (components/couple/shell/nav.ts); a test keeps them in line.
import type { FeatureKey } from "@/lib/entitlements/features";
import { seatingStepHref } from "@/lib/couple/home-steps";

export const STEP_COUNT = 9;
/** The screen after the last step. */
export const THANKS_HREF = "/couple/thanks";
/** Step 1, where the thank-you screen sends the couple back to. */
export const FIRST_STEP_HREF = "/couple/agenda";

export interface StepFlowInput {
  /** The event's rooms; a mini-event (or an event with no room) passes none. */
  rooms: { id: string }[];
  isWedding: boolean;
  lockedFeatures: FeatureKey[];
}

export interface StepFlowItem {
  /** 1–9, as in the sidebar. */
  n: number;
  key: string;
  label: string;
  href: string;
  /** Locked by the package, or not for this kind of event: the bar skips it. */
  skipped: boolean;
}

interface StepDef {
  n: number;
  key: string;
  label: string;
  href: (input: StepFlowInput) => string;
  feature?: (input: StepFlowInput) => FeatureKey | undefined;
  weddingOnly?: boolean;
}

const STEP_DEFS: StepDef[] = [
  { n: 1, key: "agenda", label: "Агенда", href: () => "/couple/agenda", feature: () => "agenda" },
  { n: 2, key: "invitation", label: "Покана", href: () => "/couple/invitation", feature: () => "invitation" },
  { n: 3, key: "guests", label: "Гости и потврди", href: () => "/couple/guests" },
  {
    n: 4,
    key: "seating",
    label: "Маси и покани",
    href: (i) => seatingStepHref(i.rooms, []),
    feature: (i) => (i.rooms.length > 0 ? "seating" : "personal_invite_links"),
  },
  { n: 5, key: "reminder", label: "Потсетник", href: () => "/couple/guests#reminder", feature: () => "reminders" },
  { n: 6, key: "greetings", label: "Видео-честитки", href: () => "/couple/greetings", feature: () => "guest_greetings" },
  { n: 7, key: "album", label: "Фотографии", href: () => "/couple/album", feature: () => "photo_album" },
  { n: 8, key: "planner", label: "Чеклиста", href: () => "/couple/checklist", feature: () => "checklist" },
  { n: 9, key: "packages", label: "Пакети", href: () => "/couple/packages" },
];

/** All nine steps in order; locked and wedding-only-for-a-non-wedding ones are marked skipped. */
export function buildStepFlow(input: StepFlowInput): StepFlowItem[] {
  return STEP_DEFS.map((d) => {
    const feature = d.feature?.(input);
    const locked = Boolean(feature && input.lockedFeatures.includes(feature));
    const notForThisEvent = Boolean(d.weddingOnly && !input.isWedding);
    return { n: d.n, key: d.key, label: d.label, href: d.href(input), skipped: locked || notForThisEvent };
  });
}

/** The nearest step before `n` that is not skipped; null for the first one. */
export function prevStep(flow: StepFlowItem[], n: number): StepFlowItem | null {
  return [...flow].reverse().find((s) => s.n < n && !s.skipped) ?? null;
}

/** The nearest step after `n` that is not skipped; null after the last one (then the thank-you screen follows). */
export function nextStep(flow: StepFlowItem[], n: number): StepFlowItem | null {
  return flow.find((s) => s.n > n && !s.skipped) ?? null;
}

/** Where ПОНАТАМУ goes from step `n`. */
export function nextHref(flow: StepFlowItem[], n: number): string {
  return nextStep(flow, n)?.href ?? THANKS_HREF;
}

/**
 * ПОНАТАМУ never blocks — the couple can come back and fill things in later —
 * with one exception: step 1 stays put while the agenda has no items at all.
 */
export function nextBlockedReason(n: number, agendaCount: number): string | null {
  return n === 1 && agendaCount === 0 ? "Додајте барем една точка во агендата за да продолжите." : null;
}

/** Scheduled by default, so it says nothing about the couple having started. */
const REMINDER_STEP = 5;

/** Почетна's button: the first step that is open (done === false, not locked), else step 1. */
export function firstOpenStep(steps: { n: number; href: string; done: boolean | null; locked: boolean }[]): { n: number; href: string; started: boolean } {
  const counted = steps.filter((s) => !s.locked);
  // Step 5 (the reminder) is already "done" on a fresh event (it is scheduled by default), so it does not mean they started.
  const started = counted.some((s) => s.done === true && s.n !== REMINDER_STEP);
  const open = counted.find((s) => s.done === false);
  const first = open ?? counted[0] ?? steps[0];
  return { n: first.n, href: first.href, started };
}

/** The short instruction at the top of each step page. */
export const STEP_INTROS: Record<number, string> = {
  1: "Започнете со креирање на агендата за вашиот настан. Внесете ги активностите, времето и локациите на кои ќе се одвиваат. За додавање локација, можете да внесете линк од Google Maps, кој ќе им овозможи на гостите лесно да ја пронајдат локацијата. Агендата можете да ја дополнувате и менувате во текот на организацијата на настанот. Сите внесени промени автоматски се зачувуваат.",
  2: "Креирајте ја вашата покана според сопствен стил и желба. Изберете дизајн, додајте фотографија и внесете го текстот со кој ќе ги поканите вашите гости. Во секој момент можете да го прегледате финалниот изглед на поканата и да ги уредувате внесените информации.",
  3: "Внесете ги гостите што ги каните. Подоцна на истото место гледате кој потврдил, кој одбил и кој сè уште нема одговор.",
  4: "Распоредете ги гостите по маси и седишта, а потоа испратете им ги поканите. Пред испраќање проверете дали листата на гости е точна.",
  5: "Закажете потсетник за гостите што потврдиле или ќе одговорат подоцна. Тој автоматски им го праќа личниот линк од поканата, за да ја проверат или променат потврдата. На рачно додадените гости не им се праќа email.",
  6: "Тука ќе се собираат видео-честитките и пораките што гостите ќе ви ги оставаат преку поканата. Можете да ги гледате, да ги преземате и да ги чувате како спомен.",
  7: "Тука ќе ги најдете фотографиите што гостите ги споделуваат за време на настанот. Споделете го QR-кодот на масите за да може сите лесно да прикачуваат.",
  8: "Чеклистата ви помага да не заборавите ништо. Следете ги задачите по рок, додавајте свои задачи и штиклирајте го она што е завршено.",
  9: "Погледнете што вклучува секој пакет. Ако ви треба повеќе простор или дополнителни функции, обратете се до вашиот ресторан за активирање.",
};

/** Step 4 without a seating editor (a mini-event) is only sending the invitations. */
const INVITES_INTRO = "Испратете им ги поканите на гостите. Пред испраќање проверете дали листата на гости е точна.";

/** The text of step `n`; on /couple/guests#invites step 4 has no tables to arrange. */
export function stepIntroText(n: number, hash = ""): string | undefined {
  return n === 4 && hash.replace(/^#/, "") === "invites" ? INVITES_INTRO : STEP_INTROS[n];
}

/**
 * Which step a location is: /couple/guests hosts steps 3, 4 (mini-event)
 * and 5, told apart by the hash. Null for a page that is not a step.
 */
export function stepFromLocation(pathname: string, hash: string): number | null {
  const h = hash.replace(/^#/, "");
  if (pathname === "/couple/guests" || pathname.startsWith("/couple/guests/")) {
    if (h === "invites") return 4;
    if (h === "reminder") return 5;
    return 3;
  }
  if (pathname.startsWith("/couple/seating/")) return 4;
  const byPath: [string, number][] = [
    ["/couple/agenda", 1],
    ["/couple/invitation", 2],
    ["/couple/greetings", 6],
    ["/couple/album", 7],
    ["/couple/checklist", 8],
    ["/couple/packages", 9],
  ];
  return byPath.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1] ?? null;
}
