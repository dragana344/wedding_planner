// Macedonian labels for guest fields, shared by the couple's guest list, the
// CSV export and the detail panel (no server-only imports: used client-side).
import type { GuestAttendance, GuestSide, InvitationChannel, RsvpStatus } from "@/lib/couple/guests";

export const STATUS_LABELS: Record<RsvpStatus, string> = {
  invited: "Поканет",
  pending: "Во исчекување",
  confirmed: "Потврден",
  declined: "Одбиен",
  later: "Ќе одговори подоцна",
};

export const SIDE_LABELS: Record<GuestSide, string> = { bride: "Невеста", groom: "Младоженец", shared: "Заедничка" };

/** Label of the free-text group / family name (column header, filter, form). */
export const GROUP_LABEL = "Група / семејство";

export const CHANNEL_LABELS: Record<InvitationChannel, string> = {
  whatsapp: "WhatsApp",
  viber: "Viber",
  sms: "SMS",
  email: "Email",
  link: "Линк",
};

/** The badge on a guest the couple typed in by hand (pack D). */
export const MANUAL_GUEST_BADGE = "РАЧНО ДОДАДЕН ГОСТ";

/**
 * What the couple can answer for a guest they add by hand — the same
 * "confirmed" / "declined" / "pending" as everywhere (pending stays the
 * default and means "not yet known").
 */
export const ADD_STATUS_OPTIONS: { value: "confirmed" | "declined" | "pending"; label: string }[] = [
  { value: "confirmed", label: "Потврдено присуство" },
  { value: "declined", label: "Нема да присуствува" },
  { value: "pending", label: "Сè уште не е потврдено" },
];

/** 0211: which part of the day a guest is invited to. */
export const ATTENDANCE_LABELS: Record<GuestAttendance, string> = {
  all_day: "Целодневен",
  restaurant_only: "Само ресторан",
};

/** Shown instead of the attendance choice when the package has no personal invitation links (the choice would do nothing). */
export const ATTENDANCE_NEEDS_LINKS_NOTE = "Присуството (целодневен / само ресторан) работи само со лични линкови за поканата, кои не се во вашиот пакет.";
