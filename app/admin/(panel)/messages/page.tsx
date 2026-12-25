import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { countStaleVenueTickets, listInbox, STALE_ROUTING_FILTER } from "@/lib/admin/queries";
import { InboxTable } from "@/components/admin/InboxTable";

export const dynamic = "force-dynamic";

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ status?: string; source?: string; routing?: string }> }) {
  await requireAdmin({ page: true });
  const { status, source, routing } = await searchParams;
  const [rows, stale] = await Promise.all([
    listInbox({ status, source, routing }),
    // A failed count only hides the reminder.
    countStaleVenueTickets().catch(() => 0),
  ]);
  return (
    <div className="wrap">
      <form className="bar msg-bar" aria-label="Филтер на пораки">
        <select className="fld" name="source" defaultValue={source ?? ""} aria-label="Извор">
          <option value="">Сите извори</option>
          <option value="public">Јавна форма</option>
          <option value="venue">Локали</option>
          <option value="couple">Парови</option>
        </select>
        <select className="fld" name="status" defaultValue={status ?? ""} aria-label="Статус">
          <option value="">Сите статуси</option>
          <option value="new">Нови</option>
          <option value="in_progress">Во тек</option>
          <option value="done">Решени</option>
        </select>
        {/* Decision 7 (0206): a couple's ticket goes to its venue first. */}
        <select className="fld" name="routing" defaultValue={routing ?? ""} aria-label="Кај кого е">
          <option value="">Кај сите</option>
          <option value="venue">Кај локалот</option>
          <option value="forwarded">Препратено</option>
          <option value="admin">До админ</option>
          <option value={STALE_ROUTING_FILTER}>Чека кај локалот &gt; 3 дена</option>
        </select>
        <button className="btn btn-ghost" type="submit">
          Филтрирај
        </button>
      </form>

      {/* 0208: couples' tickets their venue hasn't answered for over 3 days. */}
      {stale > 0 && routing !== STALE_ROUTING_FILTER ? (
        <p>
          <Link className="pill p-warn" href={`/admin/messages?routing=${STALE_ROUTING_FILTER}`}>
            Чека кај локалот &gt; 3 дена: {stale}
          </Link>
        </p>
      ) : null}

      {rows.length === 500 ? <p className="muted">Прикажани се последните 500.</p> : null}

      <section className="panel">
        {rows.length === 0 ? <p className="s1-empty">Нема пораки што одговараат на филтерот.</p> : <InboxTable rows={rows} />}
      </section>
    </div>
  );
}
