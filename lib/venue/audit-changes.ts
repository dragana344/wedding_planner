// Decision 6: an audit row says what changed — details.changes, one entry
// per changed field: { field, before, after }. Names and contact values of
// couples, guests and clients never go in (audit_log is append-only and
// can't be erased, 0177): those fields are recorded as { field, changed:
// true } only ("контакт променет"). Dates, times, halls (by name: hall
// names aren't personal), statuses, money and counts are fine. Pure, so the
// routes, Известувања and the tests share it.
import { STATUS_META, TYPE_META } from "./event-display";
import { formatDen } from "@/lib/money";

export type AuditValue = string | number | boolean | null | string[];
export type AuditChange = { field: string; before?: AuditValue; after?: AuditValue; changed?: true };
export type AuditSnapshot = Record<string, AuditValue | undefined>;

/** Fields whose values are personal: only the fact that they changed is kept. */
export const PRIVATE_FIELDS = new Set(["contact", "couple_names", "event_type_label"]);

const MAX_STRING = 60;
const MAX_LIST = 8;
const MAX_JSON = 3000; // audit_log.details is capped at 4000 bytes (0042)

function same(a: AuditValue | undefined, b: AuditValue | undefined): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = Array.isArray(a) ? [...a].sort() : [];
    const y = Array.isArray(b) ? [...b].sort() : [];
    return x.length === y.length && x.every((v, i) => v === y[i]);
  }
  return (a ?? null) === (b ?? null);
}

function clip(value: AuditValue | undefined): AuditValue {
  if (value === undefined) return null;
  if (typeof value === "string") return value.slice(0, MAX_STRING);
  if (Array.isArray(value)) return [...value].sort().slice(0, MAX_LIST).map((v) => v.slice(0, 40));
  return value;
}

/**
 * The fields that differ between two snapshots, in the order of `after`'s
 * keys. A field missing from `after` was not part of the edit and is
 * skipped. Private fields only say that they changed.
 */
export function diffSnapshots(before: AuditSnapshot, after: AuditSnapshot): AuditChange[] {
  const changes: AuditChange[] = [];
  for (const field of Object.keys(after)) {
    if (after[field] === undefined || same(before[field], after[field])) continue;
    changes.push(PRIVATE_FIELDS.has(field) ? { field, changed: true } : { field, before: clip(before[field]), after: clip(after[field]) });
  }
  // A very long list (many menus renamed at once) would not fit the row: keep the fields, drop the values.
  if (JSON.stringify(changes).length > MAX_JSON) return changes.map((c) => ({ field: c.field, changed: true }));
  return changes;
}

const LABELS: Record<string, string> = {
  event_date: "Датум",
  date: "Датум",
  start_time: "Почеток",
  end_time: "Крај",
  status: "Статус",
  reservation_status: "Статус",
  event_type: "Вид",
  guest_count_estimate: "Гости (проценка)",
  party_size: "Гости",
  rooms: "Сала",
  room: "Сала",
  menus: "Мени",
  tables: "Маси",
  rsvp_deadline: "Рок за одговор",
  seating_self_edit_enabled: "Парот го уредува седењето",
  total_price: "Вкупна цена",
  deposit_paid: "Капар",
  amount_paid: "Платено вкупно",
  price_per_guest: "Цена по гостин",
  contracted_guests: "Договорени гости",
  // Halls, floor plans, table types and menus (0190).
  name: "Име",
  address: "Адреса",
  map_url: "Линк до мапа",
  width_cm: "Ширина (см)",
  height_cm: "Длабочина (см)",
  length_cm: "Должина (см)",
  x_cm: "Позиција лево (см)",
  y_cm: "Позиција горе (см)",
  rotation_deg: "Ротација (°)",
  shape: "Облик",
  seats: "Места",
  quantity: "Количина",
  price: "Цена",
  course: "Вид јадење",
  allergen_tags: "Алергени",
  is_vegetarian: "Вегетаријанско",
  is_vegan: "Веганско",
  photo: "Фотографија",
  description: "Опис",
  dishes: "Јадења",
};

const SHAPES: Record<string, string> = { round: "Тркалезна", rectangular: "Правоаголна" };
const COURSES: Record<string, string> = { starter: "Предјадење", main: "Главно јадење", dessert: "Десерт", other: "Друго" };

const PRIVATE_LINES: Record<string, string> = {
  contact: "контакт променет",
  couple_names: "имиња променети",
  event_type_label: "вид (друго) променет",
};

const RESERVATION_STATUS: Record<string, string> = {
  reserved: "Резервирано",
  seated: "Присутни гости",
  completed: "Завршена",
  cancelled: "Откажана",
};

const DATE_FIELDS = new Set(["event_date", "date", "rsvp_deadline"]);
const TIME_FIELDS = new Set(["start_time", "end_time"]);
const MONEY_FIELDS = new Set(["total_price", "deposit_paid", "amount_paid", "price_per_guest", "price"]);

function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

function formatValue(field: string, value: AuditValue | undefined): string {
  if (field === "seating_self_edit_enabled") return value === true ? "Вклучено" : value === false ? "Исклучено" : "по локалот";
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
  if (typeof value === "boolean") return value ? "Да" : "Не";
  if (DATE_FIELDS.has(field) && typeof value === "string") return dmy(value);
  if (TIME_FIELDS.has(field) && typeof value === "string") return value.slice(0, 5);
  if (MONEY_FIELDS.has(field) && Number.isFinite(Number(value))) return formatDen(Number(value));
  if (field === "status") return STATUS_META[value as keyof typeof STATUS_META]?.label ?? String(value);
  if (field === "reservation_status") return RESERVATION_STATUS[String(value)] ?? String(value);
  if (field === "event_type") return TYPE_META[value as keyof typeof TYPE_META]?.label ?? String(value);
  if (field === "shape") return SHAPES[String(value)] ?? String(value);
  if (field === "course") return COURSES[String(value)] ?? String(value);
  if (field === "rotation_deg" || field.endsWith("_cm")) return String(Math.round(Number(value)));
  return String(value);
}

function isChange(c: unknown): c is AuditChange {
  return typeof c === "object" && c !== null && typeof (c as AuditChange).field === "string";
}

/** "Датум: 12.06.2027 → 19.06.2027 · Сала: Голема → Тераса" — null when there is nothing to show. */
export function formatAuditChanges(changes: unknown): string | null {
  if (!Array.isArray(changes)) return null;
  const parts = changes.filter(isChange).map((c) => {
    if (PRIVATE_LINES[c.field]) return PRIVATE_LINES[c.field];
    const label = LABELS[c.field] ?? c.field;
    if (c.changed) return `${label}: променето`;
    return `${label}: ${formatValue(c.field, c.before)} → ${formatValue(c.field, c.after)}`;
  });
  return parts.length ? parts.join(" · ") : null;
}
