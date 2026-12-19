import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeChange } from "@/lib/changes/format";
import { countOf } from "@/lib/plural";
import { SECTIONS_FOR_VIEWER, SECTION_LABELS } from "@/lib/changes/rules";
import type { ChangeSection } from "@/lib/changes/types";
import { formatMkDate, todayIn } from "@/lib/date";
import { formatAuditChanges } from "@/lib/venue/audit-changes";
import { type NotificationColor, venueKindColor } from "@/lib/notification-colors";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// "Известувања" (B9): the venue's recent activity from the audit log (0042)
// plus newly created events, read with the staff client (RLS keeps it to the
// venue). The audit log never holds names (0177), so couple names come from events.
// The couple's changes and menu numbers live in service-role-only tables, so
// they are read with the service-role client, scoped to this venue's events.

export type NotificationKind =
  | "event_created"
  | "credentials_created"
  | "password_regenerated"
  | "event_deleted"
  | "event_cancelled"
  | "reservation_cancelled"
  | "reservation_deleted"
  | "reservation_created"
  | "reservation_seated"
  | "reservation_completed"
  | "reservation_restored"
  | "reservation_tables_changed"
  | "event_updated"
  | "event_contact_updated"
  | "event_finance_updated"
  | "manager_added"
  | "manager_removed"
  | "data_erased"
  | "data_exported"
  | "couple_change"
  | "menu_numbers"
  | "seating_sent"
  | "seating_approved"
  | "seating_rejected"
  | "venue_setup";

/** What "Видено" on a notification confirms (manager only). */
export type SeenAction = {
  eventId: string;
  section: "guest_count" | "contact" | "numbers" | "menu_numbers";
  upTo: string;
  submissionId?: string;
};

export interface VenueNotification {
  id: string;
  at: string;
  kind: NotificationKind;
  eventId: string | null;
  title: string;
  detail: string | null;
  color: NotificationColor;
  unseen: boolean;
  seenAction?: SeenAction;
}

// manager_password_changed and the eight venue-settings actions (name,
// profile, brand color, layout password, account email/password, logo set/
// removed) are deliberately left out of this map — they are still written
// to audit_log (0133's manager_name attribution applies to them too), but
// the user asked for them to never show up here (2026-11-02).
const ACTIONS: Record<string, { kind: NotificationKind; title: string }> = {
  couple_credentials_created: { kind: "credentials_created", title: "Креирана најава за парот" },
  couple_password_regenerated: { kind: "password_regenerated", title: "Нова лозинка за парот" },
  event_deleted: { kind: "event_deleted", title: "Избришан настан" },
  // 0174. "Guests left" (reservation_completed) and restores are audited
  // too, but would only crowd this list.
  event_cancelled: { kind: "event_cancelled", title: "Откажан настан" },
  reservation_cancelled: { kind: "reservation_cancelled", title: "Откажана резервација" },
  reservation_deleted: { kind: "reservation_deleted", title: "Избришана резервација" },
  reservation_tables_changed: { kind: "reservation_tables_changed", title: "Променети маси" },
  event_updated: { kind: "event_updated", title: "Изменет настан" },
  event_contact_updated: { kind: "event_contact_updated", title: "Изменет контакт на парот" },
  event_finance_updated: { kind: "event_finance_updated", title: "Изменети финансии" },
  seating_sent: { kind: "seating_sent", title: "Парот испрати распоред на седење" },
  seating_approved: { kind: "seating_approved", title: "Парот го одобри распоредот" },
  seating_rejected: { kind: "seating_rejected", title: "Парот го одби распоредот" },
  manager_added: { kind: "manager_added", title: "Додаден менаџер" },
  manager_removed: { kind: "manager_removed", title: "Отстранет менаџер" },
  event_personal_data_erased: { kind: "data_erased", title: "Избришани лични податоци" },
  privacy_export: { kind: "data_exported", title: "Извоз на податоци" },
  // Halls, floor plans, table types and menus (0189, 0190): manager actions.
  // The title names the hall, dish or package (never a person).
  room_created: { kind: "venue_setup", title: "Нова сала" },
  room_updated: { kind: "venue_setup", title: "Изменета сала" },
  room_archived: { kind: "venue_setup", title: "Архивирана сала" },
  room_deleted: { kind: "venue_setup", title: "Избришана сала" },
  room_restored: { kind: "venue_setup", title: "Вратена сала" },
  room_element_deleted: { kind: "venue_setup", title: "Отстранет елемент од планот" },
  room_element_archived: { kind: "venue_setup", title: "Архивирана маса од планот" },
  room_layout_undone: { kind: "venue_setup", title: "Вратен чекор во планот" },
  room_layout_redone: { kind: "venue_setup", title: "Повторен чекор во планот" },
  room_preset_loaded: { kind: "venue_setup", title: "Вчитан план" },
  table_type_created: { kind: "venue_setup", title: "Нов вид маса" },
  table_type_updated: { kind: "venue_setup", title: "Изменет вид маса" },
  table_type_deleted: { kind: "venue_setup", title: "Избришан вид маса" },
  menu_item_created: { kind: "venue_setup", title: "Ново јадење" },
  menu_item_updated: { kind: "venue_setup", title: "Изменето јадење" },
  menu_item_deleted: { kind: "venue_setup", title: "Избришано јадење" },
  menu_template_created: { kind: "venue_setup", title: "Нов пакет" },
  menu_template_updated: { kind: "venue_setup", title: "Изменет пакет" },
  menu_template_archived: { kind: "venue_setup", title: "Архивиран пакет" },
  menu_template_deleted: { kind: "venue_setup", title: "Избришан пакет" },
  menu_template_restored: { kind: "venue_setup", title: "Вратен пакет" },
};

// The day-to-day reservation steps would crowd the list, so they show only
// when filtering by one person ("what did Марко do today", decision 6).
const PERSON_ACTIONS: Record<string, { kind: NotificationKind; title: string }> = {
  reservation_created: { kind: "reservation_created", title: "Нова резервација" },
  reservation_seated: { kind: "reservation_seated", title: "Гостите седнаа" },
  reservation_completed: { kind: "reservation_completed", title: "Гостите заминаа" },
  reservation_restored: { kind: "reservation_restored", title: "Вратена резервација" },
  // Every move of a table would crowd the list too (0190).
  room_layout_edited: { kind: "venue_setup", title: "Изменет план на сала" },
  room_preset_saved: { kind: "venue_setup", title: "Зачуван план" },
};

const ELEMENT_LABELS: Record<string, string> = {
  stage: "Бина", dance_floor: "Танц подиум", bar_movable: "Шанк", music: "Музика", photo_stage: "Бина за сликање",
  wall: "Ѕид", pillar: "Столб", door: "Врата", bar_fixed: "Фиксен шанк", entrance: "Влез", wc: "WC", other: "Друго",
};
const TABLE_ROLE_LINES: Record<string, string> = { couple: "Маса на младенците", head: "Главна маса", crew: "Маса за музика и фотографи" };
const LAYOUT_OPS: Record<string, string> = { add: "додадено", move: "поместено", resize: "сменета големина", rotate: "ротирано" };

/** "Маса 3", "Бина" … for a floor-plan row (0190); null for other rows. */
function elementLine(d: Record<string, unknown>): string | null {
  if (typeof d.element_type !== "string") return null;
  let what: string;
  if (d.element_type === "table") {
    what = typeof d.table_role === "string" && TABLE_ROLE_LINES[d.table_role]
      ? TABLE_ROLE_LINES[d.table_role]
      : typeof d.table_number === "number" ? `Маса ${d.table_number}` : "Маса";
  } else {
    what = ELEMENT_LABELS[d.element_type] ?? "Елемент";
  }
  const op = typeof d.op === "string" ? LAYOUT_OPS[d.op] : null;
  return op ? `${what} ${op}` : what;
}

/** The hall, dish or package a setup row is about (its own name, never a person's). */
function setupName(d: Record<string, unknown>): string | null {
  const name = typeof d.name === "string" ? d.name : typeof d.room_name === "string" ? d.room_name : null;
  return name?.trim() || null;
}

type AuditRow = {
  id: number | string;
  occurred_at: string;
  action: string;
  event_id: string | null;
  target_id?: string | null;
  details: Record<string, unknown> | null;
  /** Which elevated manager did this — null for actions outside manager elevation, or venues with only one manager (0133). */
  manager_name: string | null;
  /** The name a staff member typed for an action without a manager login (0188). */
  staff_name?: string | null;
};

const DATED_ACTIONS = new Set([
  "event_deleted", "event_cancelled", "reservation_cancelled", "reservation_deleted",
  "reservation_created", "reservation_seated", "reservation_completed", "reservation_restored", "reservation_tables_changed",
]);
// Their 'changes' only repeat the title ("Откажана резервација": Резервирано → Откажана).
const STATUS_ONLY_ACTIONS = new Set(["event_cancelled", "reservation_cancelled", "reservation_seated", "reservation_completed", "reservation_restored"]);

/** The event/reservation date (and a reservation's time), what changed, and who did it (manager or staff), joined for display. */
function detailFor(row: AuditRow, managerNames: boolean): string | null {
  const d = row.details ?? {};
  const date = typeof d.event_date === "string" ? d.event_date : typeof d.date === "string" ? d.date : null;
  const who = row.manager_name ? (managerNames ? row.manager_name : "менаџер") : (row.staff_name ?? null);
  const parts = [
    DATED_ACTIONS.has(row.action) && date ? formatMkDate(date) : null,
    elementLine(d),
    typeof d.preset_name === "string" ? `план „${d.preset_name}“` : null,
    row.action === "room_archived" ? "останува на минатите настани" : null,
    row.action.startsWith("reservation_") && typeof d.start_time === "string" ? d.start_time.slice(0, 5) : null,
    STATUS_ONLY_ACTIONS.has(row.action) ? null : formatAuditChanges(d.changes),
    who ? `од ${who}` : null,
  ];
  const joined = parts.filter(Boolean).join(" · ");
  return joined || null;
}

export async function listVenueNotifications(
  client: SupabaseClient,
  venueId: string,
  limit = 50,
  range?: { from: string; to: string },
  color?: NotificationColor,
  person?: string,
  /** Off for the shared staff login: a manager's row then says only "од менаџер". */
  { managerNames = true }: { managerNames?: boolean } = {}
): Promise<VenueNotification[]> {
  // One person's view (manager or staff, 0188) also lists the reservation steps.
  const known = person ? { ...ACTIONS, ...PERSON_ACTIONS } : ACTIONS;
  // The colour filter applies before the merge-sort-limit, so a colour shows
  // its own newest `limit` items, not the reds among the newest overall.
  const actions = Object.keys(known).filter((a) => !color || venueKindColor(known[a].kind) === color);
  const wantAudit = actions.length > 0;
  // "What did X do" only ever applies to audit_log rows: new-event and
  // couple-change/menu-numbers items were never a manager's or staff
  // member's own action, so a person filter drops both kinds entirely.
  const wantEvents = !person && (!color || venueKindColor("event_created") === color);
  const wantCouple = !person && (!color || color === "yellow" || color === "green");
  const none = { data: [] as never[], error: null };
  // Read on the server, not with the staff login's session, which may not see
  // the managers' names (0240): every query names the venue itself.
  const log = createServiceRoleClient();
  let auditQuery = log
    .from("audit_log")
    .select("id, occurred_at, action, event_id, target_id, details, manager_name, staff_name")
    .eq("venue_id", venueId)
    .in("action", actions);
  // actor_name = manager_name, else staff_name (0188).
  if (person) auditQuery = managerNames ? auditQuery.eq("actor_name", person) : auditQuery.eq("staff_name", person).is("manager_name", null);
  let eventsQuery = client.from("events").select("id, couple_names, event_date, created_at").eq("venue_id", venueId);
  if (range) {
    auditQuery = auditQuery.gte("occurred_at", range.from).lte("occurred_at", range.to);
    eventsQuery = eventsQuery.gte("created_at", range.from).lte("created_at", range.to);
  }
  const [audit, events] = await Promise.all([
    wantAudit ? auditQuery.order("occurred_at", { ascending: false }).limit(limit) : Promise.resolve(none),
    wantEvents ? eventsQuery.order("created_at", { ascending: false }).limit(limit) : Promise.resolve(none),
  ]);
  if (audit.error) throw audit.error;
  if (events.error) throw events.error;

  // 0189: a booking the form discarded (its tables were taken meanwhile)
  // never happened — its 'reservation_created' row is hidden with it.
  let auditRows = (audit.data ?? []) as AuditRow[];
  const createdIds = auditRows.filter((r) => r.action === "reservation_created" && r.target_id).map((r) => r.target_id as string);
  if (createdIds.length) {
    const { data: discarded, error: discardedError } = await log
      .from("audit_log")
      .select("target_id")
      .eq("venue_id", venueId)
      .eq("action", "reservation_discarded")
      .in("target_id", createdIds);
    if (discardedError) throw discardedError;
    const gone = new Set((discarded ?? []).map((r) => r.target_id as string));
    if (gone.size) auditRows = auditRows.filter((r) => !(r.action === "reservation_created" && gone.has(r.target_id as string)));
  }

  const names = new Map((events.data ?? []).map((e) => [e.id, e.couple_names as string]));
  const missing = Array.from(new Set(auditRows.map((r) => r.event_id).filter((id): id is string => !!id && !names.has(id))));
  if (missing.length) {
    const { data } = await client.from("events").select("id, couple_names").in("id", missing);
    for (const e of data ?? []) names.set(e.id, e.couple_names);
  }

  const fromAudit: VenueNotification[] = auditRows.map((row) => {
    const meta = known[row.action];
    const name = row.event_id ? names.get(row.event_id) : meta.kind === "venue_setup" ? (setupName(row.details ?? {}) ?? undefined) : undefined;
    return {
      id: `a${row.id}`,
      at: row.occurred_at,
      kind: meta.kind,
      color: venueKindColor(meta.kind),
      unseen: false,
      eventId: row.event_id,
      title: name ? `${meta.title}: ${name}` : meta.title,
      detail: detailFor(row, managerNames),
    };
  });
  const fromEvents: VenueNotification[] = (events.data ?? []).map((e) => ({
    id: `e${e.id}`,
    at: e.created_at,
    kind: "event_created",
    color: venueKindColor("event_created"),
    unseen: false,
    eventId: e.id,
    title: `Нов настан: ${e.couple_names}`,
    detail: `Датум: ${formatMkDate(e.event_date)}`,
  }));

  const fromCouple = wantCouple
    ? await coupleNotifications(venueId, limit, range, color)
    : [];

  return [...fromAudit, ...fromEvents, ...fromCouple].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

type EventEmbed = { venue_id: string; couple_names: string; event_date: string };
type ChangeRow = { id: string; event_id: string; section: ChangeSection; side: "venue" | "couple"; changed_by: string | null; field: string; old_value: unknown; new_value: unknown; changed_at: string; events: EventEmbed };
type SubmissionRow = { id: string; event_id: string; sent_at: string; total: number; seen_at: string | null; source: "couple" | "auto" | "venue"; unanswered: number | null; estimated_total?: number | null; events: EventEmbed };

/**
 * The couple's changes and menu numbers for the venue's own events
 * (service-role read). Each source is scoped to the venue by a join on
 * events, ranged and limited in SQL, so a big venue never sends its whole
 * event list in a URL. The venue side counts every couple change: the
 * couple's first login only gates the couple's own marks.
 */
async function coupleNotifications(venueId: string, limit: number, range?: { from: string; to: string }, color?: NotificationColor): Promise<VenueNotification[]> {
  const db = createServiceRoleClient();
  const today = todayIn();
  // Only load the lists of the wanted colour, so the limit counts just those.
  const wantChanges = !color || color === "yellow";
  const wantNumbers = !color || color === "green";
  const none = { data: [] as never[], error: null };

  let changesQuery = db
    .from("event_changes")
    .select("id, event_id, section, side, changed_by, field, old_value, new_value, changed_at, events!inner(venue_id, couple_names, event_date)")
    .eq("events.venue_id", venueId)
    .eq("side", "couple");
  let submissionsQuery = db
    .from("event_menu_submissions")
    .select("id, event_id, sent_at, total, seen_at, source, unanswered, estimated_total, events!inner(venue_id, couple_names, event_date)")
    .eq("events.venue_id", venueId)
    .neq("source", "venue");
  if (range) {
    changesQuery = changesQuery.gte("changed_at", range.from).lte("changed_at", range.to);
    submissionsQuery = submissionsQuery.gte("sent_at", range.from).lte("sent_at", range.to);
  }
  const [changes, submissions] = await Promise.all([
    wantChanges ? changesQuery.order("changed_at", { ascending: false }).limit(limit) : Promise.resolve(none),
    wantNumbers ? submissionsQuery.order("sent_at", { ascending: false }).limit(limit) : Promise.resolve(none),
  ]);
  if (changes.error) throw changes.error;
  if (submissions.error) throw submissions.error;
  const couple = (changes.data ?? []) as unknown as ChangeRow[];
  const subs = (submissions.data ?? []) as unknown as SubmissionRow[];

  // What the venue has seen, and each event's latest submission (any source:
  // a venue entry supersedes the couple's), only for the events listed above.
  const changeEvents = Array.from(new Set(couple.map((c) => c.event_id)));
  const subEvents = Array.from(new Set(subs.map((s) => s.event_id)));
  const [seenRows, latestRows] = await Promise.all([
    changeEvents.length
      ? db.from("event_change_seen").select("event_id, section, seen_up_to").in("event_id", changeEvents).eq("viewer", "venue")
      : Promise.resolve(none),
    subEvents.length
      ? db.from("event_menu_submissions").select("id, event_id").in("event_id", subEvents).order("sent_at", { ascending: false })
      : Promise.resolve(none),
  ]);
  if (seenRows.error) throw seenRows.error;
  if (latestRows.error) throw latestRows.error;

  const seen = new Map<string, string>();
  for (const r of (seenRows.data ?? []) as { event_id: string; section: string; seen_up_to: string }[]) seen.set(`${r.event_id}:${r.section}`, r.seen_up_to);
  // The newest listed couple change per event+section: what Видено confirms
  // (never past what this list shows, so nothing unshown gets hidden).
  const newest = new Map<string, string>();
  for (const c of couple) {
    const key = `${c.event_id}:${c.section}`;
    const cur = newest.get(key);
    if (!cur || Date.parse(c.changed_at) > Date.parse(cur)) newest.set(key, c.changed_at);
  }

  const out: VenueNotification[] = [];
  for (const c of couple) {
    const event = c.events;
    const key = `${c.event_id}:${c.section}`;
    const seenUpTo = seen.get(key);
    const tracked = (SECTIONS_FOR_VIEWER.venue as string[]).includes(c.section);
    const unseen = tracked && event.event_date >= today && (seenUpTo === undefined || Date.parse(c.changed_at) > Date.parse(seenUpTo));
    out.push({
      id: `c${c.id}`,
      at: c.changed_at,
      kind: "couple_change",
      color: venueKindColor("couple_change"),
      eventId: c.event_id,
      title: `${SECTION_LABELS[c.section]} · ${event.couple_names}`,
      detail: describeChange(
        { id: c.id, eventId: c.event_id, section: c.section, side: c.side, changedBy: c.changed_by, field: c.field, oldValue: c.old_value, newValue: c.new_value, changedAt: c.changed_at },
        { redactPrivate: true },
      ),
      unseen,
      ...(unseen ? { seenAction: { eventId: c.event_id, section: c.section as "guest_count" | "contact" | "numbers", upTo: newest.get(key)! } } : {}),
    });
  }

  const latest = new Map<string, string>();
  for (const s of (latestRows.data ?? []) as { id: string; event_id: string }[]) if (!latest.has(s.event_id)) latest.set(s.event_id, s.id);
  for (const s of subs) {
    const event = s.events;
    const unseen = latest.get(s.event_id) === s.id && s.seen_at === null && event.event_date >= today;
    const estimated = s.estimated_total ?? 0;
    const parts = [estimated > 0 ? `Вкупно ${s.total + estimated} (од кои проценка: ${estimated})` : `Вкупно ${s.total}`];
    if (s.source === "auto") {
      parts.push("Испратено автоматски — непотполно");
      if (s.unanswered) parts.push(`${countOf(s.unanswered, "гостин", "гости")} без одговор`);
    }
    out.push({
      id: `m${s.id}`,
      at: s.sent_at,
      kind: "menu_numbers",
      color: venueKindColor("menu_numbers"),
      eventId: s.event_id,
      title: `Бројки за мени · ${event.couple_names}`,
      detail: parts.join(" · "),
      unseen,
      ...(unseen ? { seenAction: { eventId: s.event_id, section: "menu_numbers" as const, upTo: s.sent_at, submissionId: s.id } } : {}),
    });
  }

  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/**
 * The names on this venue's audit rows, for the person filter: managers and
 * staff (0188), or without `managerNames` only the ones staff typed (0238).
 */
export async function listAuditPeople(venueId: string, { managerNames }: { managerNames: boolean }): Promise<string[]> {
  const { data, error } = await createServiceRoleClient().rpc(managerNames ? "venue_audit_people" : "venue_audit_staff_names", { p_venue_id: venueId });
  if (error) throw error;
  return (data ?? []) as string[];
}
