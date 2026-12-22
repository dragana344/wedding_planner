import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Client } from "pg";

// SEC-007: every public table has RLS, and every table is classified. A new
// table fails this test until someone decides who may touch it and adds it
// below (and grants accordingly in its migration).

/** Tables the venue panel reads/writes from the browser as `authenticated`, gated by RLS policies. */
const STAFF_TABLES = [
  "venues",
  "venue_staff",
  "rooms",
  "table_types",
  "menu_templates",
  "menu_items",
  "menu_template_items",
  "events",
  "event_rooms",
  "event_menu_templates",
  "event_menu_submissions",
  "event_showcase_photos",
  "room_fixed_elements",
  "room_layout_elements",
  "room_layout_presets",
  "event_layout_elements",
  "event_seat_assignments",
  "reservations",
  "reservation_tables",
  "audit_log",
];

/** Tables only server code touches, with the service-role client. No API-role grants, no policies. */
const SERVICE_ROLE_ONLY_TABLES = [
  "event_credentials",
  "event_co_organizers",
  "event_reminders",
  "couple_sessions",
  "event_guests",
  "event_invitations",
  "event_agenda_items",
  "event_budget_items",
  // 0201: a budget item's payments, read and written only by the couple's budget routes.
  "event_budget_payments",
  "event_checklist_items",
  "event_checklist_subtasks",
  "event_locations",
  "event_guest_menu_counts",
  "event_rsvp_answers",
  "event_changes",
  "event_change_seen",
  "event_couple_reminders",
  "event_notes",
  "contact_submissions",
  "rate_limits",
  // 0237: emails waiting to tell the owner that the venue login changed.
  "venue_login_alerts",
  "storage_cleanup_queue",
  "auth_user_deletion_retries",
  "plans",
  "plan_features",
  "venue_feature_overrides",
  // 0205: manual billing, written only by the admin panel (service role).
  "venue_payments",
  "event_feature_overrides",
  "platform_settings",
  "pricing_cards",
  "vendor_partners",
  "event_albums",
  "event_photos",
  "event_greetings",
  "support_tickets",
  "support_ticket_messages",
  "admin_tasks",
  "admin_task_comments",
  "venue_managers",
  "venue_manager_elevations",
  "event_seating_proposals",
  // 0187: a deleted event's business record, read only by the reports route.
  "deleted_event_records",
];

let db: Client;

beforeAll(async () => {
  db = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await db.connect();
});

afterAll(async () => {
  await db.end();
});

async function publicTables(): Promise<{ name: string; rls: boolean; policies: number }[]> {
  const { rows } = await db.query(`
    select c.relname as name, c.relrowsecurity as rls,
           (select count(*) from pg_policy p where p.polrelid = c.oid)::int as policies
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
    order by 1`);
  return rows;
}

describe("RLS guard (SEC-007)", () => {
  it("has row level security enabled on every public table", async () => {
    const withoutRls = (await publicTables()).filter((t) => !t.rls).map((t) => t.name);
    expect(withoutRls).toEqual([]);
  });

  it("classifies every public table as staff (RLS policies) or service-role only", async () => {
    const known = new Set([...STAFF_TABLES, ...SERVICE_ROLE_ONLY_TABLES]);
    const unclassified = (await publicTables()).map((t) => t.name).filter((n) => !known.has(n));
    expect(unclassified, "new table: add it to STAFF_TABLES or SERVICE_ROLE_ONLY_TABLES").toEqual([]);
  });

  it("gives every staff table at least one policy and service-role tables none", async () => {
    const tables = new Map((await publicTables()).map((t) => [t.name, t]));
    for (const name of STAFF_TABLES) expect(tables.get(name)?.policies, name).toBeGreaterThan(0);
    for (const name of SERVICE_ROLE_ONLY_TABLES) expect(tables.get(name)?.policies, name).toBe(0);
  });

  it("grants authenticated nothing on service-role-only tables", async () => {
    const { rows } = await db.query(
      `select table_name from information_schema.role_table_grants
       where grantee = 'authenticated' and table_schema = 'public' and table_name = any($1)`,
      [SERVICE_ROLE_ONLY_TABLES],
    );
    expect(rows).toEqual([]);
  });

  // 0243: Supabase's advisor warns about a function whose search_path the caller can change.
  it("gives every function of ours a fixed search_path", async () => {
    const { rows } = await db.query(
      `select p.oid::regprocedure::text as name from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
         and not exists (select 1 from unnest(p.proconfig) as setting where setting like 'search_path=%')
       order by 1`,
    );
    expect(rows.map((r) => r.name)).toEqual([]);
  });

  // 0189: staff writes that only the audited routes may make.
  it("gives authenticated no delete on halls, floor plans, table types and menus, and no reservation updates", async () => {
    const { rows } = await db.query(
      `select table_name, privilege_type from information_schema.role_table_grants
       where grantee in ('authenticated', 'anon') and table_schema = 'public'
         and ((privilege_type = 'DELETE' and table_name in ('rooms', 'room_layout_elements', 'table_types', 'menu_items', 'menu_templates', 'reservation_tables'))
           or (privilege_type = 'UPDATE' and table_name in ('reservations', 'reservation_tables')))`,
    );
    expect(rows).toEqual([]);
    const { rows: columns } = await db.query(
      `select column_name, privilege_type from information_schema.column_privileges
       where grantee = 'authenticated' and table_schema = 'public' and table_name = 'reservations' and privilege_type in ('INSERT', 'UPDATE')
       order by column_name`,
    );
    const inserted = columns.filter((c) => c.privilege_type === "INSERT").map((c) => c.column_name);
    expect(columns.filter((c) => c.privilege_type === "UPDATE")).toEqual([]);
    // The booking form never picks the id, the time it was made or a mini event link.
    for (const column of ["id", "created_at", "event_id"]) expect(inserted).not.toContain(column);
    expect(inserted).toContain("guest_name");
    const { rows: policies } = await db.query(
      `select cmd from pg_policies where schemaname = 'public' and tablename = 'reservation_tables' order by cmd`,
    );
    expect(policies.map((p) => p.cmd)).toEqual(["INSERT", "SELECT"]);
  });
});
