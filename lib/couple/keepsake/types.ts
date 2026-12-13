// The couple's whole event as one plain object (group A task 7): what the
// wedding book and the spreadsheets are built from. No server imports, so
// the builders are unit-tested with hand-made data.
import type { GuestSide, RsvpStatus } from "@/lib/couple/guests";
import type { ProgramDish } from "@/lib/couple/invitation-program";
import type { BudgetSummary } from "@/lib/couple/budget";
import { getBudgetCategoryLabel } from "@/lib/couple/budget-categories";

export type KeepsakeGuest = {
  fullName: string;
  side: GuestSide | null;
  /** 0229: the group / family name; null when none. */
  groupName?: string | null;
  status: RsvpStatus;
  partySize: number;
  childrenCount: number;
  /** "Месо ×2, Вегетаријанско ×1"; empty when nothing was chosen. */
  menuText: string;
  allergies: string | null;
  comment: string | null;
  /** Names of the people coming with them (0179). */
  householdNames?: string[];
};

export type KeepsakeTable = {
  room: string;
  title: string;
  capacity: number;
  /** Seat by seat, in seat order. */
  seats: { number: number; name: string }[];
};

export type KeepsakeData = {
  isWedding: boolean;
  coupleNames: string;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  venueName: string;
  roomNames: string[];
  invitation: {
    templateId: string;
    /** 0222: the couple's own palette on top of the template (colours only; the PDF has its own faces). */
    paletteId?: string | null;
    message: string | null;
    /** JPEG or PNG bytes (the PDF format supports only those); null otherwise. */
    photo: { data: Buffer; format: "jpg" | "png" } | null;
  } | null;
  agenda: { time: string | null; title: string; location: string | null; notes: string | null }[];
  locations: { label: string; address: string | null; mapUrl: string | null }[];
  guests: KeepsakeGuest[];
  /** The kitchen's totals: confirmed people per menu, with the dishes. */
  menus: { name: string; count: number; dishes: ProgramDish[] }[];
  attending: { people: number; children: number; parties: number };
  /** When the final numbers last went to the venue, if ever. */
  numbersSentAt: string | null;
  /** 0181: children eating no adult menu (a line of its own). */
  noMeal?: number;
  /** 0182: the last sending's people (meals + no-meal) and its estimated part. */
  numbersSent?: { people: number; estimated: number } | null;
  tables: KeepsakeTable[];
  greetings: { name: string; message: string; hasVideo: boolean; createdAt: string }[];
  budget: {
    venue: { estimated: number | null; paid: number | null };
    items: {
      category: string;
      name: string;
      estimated: number | null;
      /** The sum of `payments` (0201). */
      paid: number;
      notes: string | null;
      /** Oldest first. */
      payments: { amount: number; paidOn: string | null; paidBy: string | null; note: string | null }[];
    }[];
    totalEstimated: number;
    totalPaid: number;
  };
  checklist: { title: string; dueDate: string | null; done: boolean; subtasks: { title: string; done: boolean }[] }[];
  notes: { title: string; content: string; updatedAt: string }[];
};

/**
 * "Месо ×2, Вегетаријанско ×1, без оброк ×1" for one guest; one menu means
 * the whole confirmed party eats it, but the children without a meal (0181).
 */
export function guestMenuText(
  guest: { rsvp_status: RsvpStatus; party_size: number; menu_counts: Record<string, number>; no_meal_count?: number },
  menus: readonly { id: string; name: string }[],
): string {
  if (guest.rsvp_status !== "confirmed") return "";
  const noMeal = guest.no_meal_count ?? 0;
  const parts =
    menus.length === 1
      ? guest.party_size - noMeal > 0
        ? [`${menus[0].name} ×${guest.party_size - noMeal}`]
        : []
      : menus.filter((m) => (guest.menu_counts[m.id] ?? 0) > 0).map((m) => `${m.name} ×${guest.menu_counts[m.id]}`);
  if (noMeal > 0 && menus.length > 0) parts.push(`без оброк ×${noMeal}`);
  return parts.join(", ");
}

/** "2027-06-12" → "12.06.2027" (a payment's day in the book and the spreadsheet); null stays null. */
export function dayText(iso: string | null): string | null {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return match ? `${match[3]}.${match[2]}.${match[1]}` : null;
}

/** The couple's budget as the book and the spreadsheet show it (category labels, custom ones kept). */
export function toKeepsakeBudget(summary: BudgetSummary): KeepsakeData["budget"] {
  return {
    venue: { estimated: summary.venue.estimated_amount, paid: summary.venue.paid_amount },
    items: summary.items.map((i) => ({
      category: i.category === "other" && i.custom_label ? i.custom_label : getBudgetCategoryLabel(i.category),
      name: i.name,
      estimated: i.estimated_amount,
      paid: i.paid_amount,
      notes: i.notes,
      payments: i.payments.map((p) => ({ amount: p.amount, paidOn: p.paid_on, paidBy: p.paid_by, note: p.note })),
    })),
    totalEstimated: summary.totalEstimated,
    totalPaid: summary.totalPaid,
  };
}
