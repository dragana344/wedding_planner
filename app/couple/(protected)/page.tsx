import { headers } from "next/headers";
import Link from "next/link";
import { getEventFeaturesOnce, getEventSummaryOnce } from "@/lib/couple/page-reads";
import { getMiniEventTables } from "@/lib/couple/mini-event";
import { EventHeroCard } from "@/components/couple/EventHeroCard";
import { Icon } from "@/components/venue/shell/Icon";
import { getStorageUsage } from "@/lib/media/album";
import { formatBytes, storageBreakdown } from "@/lib/media/limits";
import { todayIn } from "@/lib/date";
import { coupleDeadlineText } from "@/lib/rsvp-deadline";
import { ChangeNotice } from "@/components/couple/ChangeNotice";
import { ReminderHeadsUpSlot } from "@/components/couple/ReminderHeadsUpSlot";
import { coupleNotice } from "@/lib/changes/couple-notice";
import { loadCoupleMarks, NO_MARKS } from "@/lib/couple/change-marks";
import { eventStartInstant, eventEndInstant } from "@/lib/couple/event-hero";
import { COUPLE_ACCESS_PHASE_HEADER, COUPLE_DOWNLOADS_HREF } from "@/lib/couple/access";
import { getGuestStats } from "@/lib/couple/guests";
import { FEATURE_KEYS } from "@/lib/entitlements/features";
import { getHomeCounts, EMPTY_HOME_COUNTS } from "@/lib/couple/home-counts";
import { buildHomeSteps } from "@/lib/couple/home-steps";
import { firstOpenStep, THANKS_HREF } from "@/lib/couple/step-flow";
import "@/components/couple/steps/steps.css";
import "./home.css";
import { menusChangedText } from "@/lib/couple/guest-menus";

export const dynamic = "force-dynamic";

export default async function CoupleDashboardPage() {
  const requestHeaders = await headers();
  const eventId = requestHeaders.get("x-couple-event-id")!;
  // Set by proxy.ts: "memories" makes the panel read-only (the cards say "Отвори").
  const readOnly = requestHeaders.get(COUPLE_ACCESS_PHASE_HEADER) === "memories";
  const [summary, storage, marks, guestStats, features, counts] = await Promise.all([
    getEventSummaryOnce(eventId),
    // The space tile is optional here: if the plan cannot be read, it is left out.
    getStorageUsage(eventId).catch(() => null),
    // The boxes are a hint: the page works without them.
    loadCoupleMarks(eventId).catch((e) => {
      console.error("Could not load the change marks", e);
      return NO_MARKS;
    }),
    // 0181: the confirmed count next to the estimate, and the menu warning — hints too.
    getGuestStats(eventId).catch((e) => {
      console.error("Could not load the guest numbers", e);
      return null;
    }),
    getEventFeaturesOnce(eventId),
    getHomeCounts(eventId).catch((e) => {
      console.error("Could not load the home counts", e);
      return EMPTY_HOME_COUNTS;
    }),
  ]);
  // Project B §3: a mini-event never gets a seating editor — this read-only
  // line is the entire "seating" story for one, so it's only ever fetched
  // when actually needed.
  const isMini = summary.seating_mode === "mini";
  const miniTables = isMini ? await getMiniEventTables(eventId) : null;
  const notices = (
    ["date_time", "rooms", "guest_count", "contact"] as const
  ).flatMap((section) => {
    const notice = coupleNotice(section, marks.unseen[section]);
    return notice ? [notice] : [];
  });
  // 0180: the venue's deadline for the guests' answers.
  const deadlineText = coupleDeadlineText({
    deadline: summary.rsvp_deadline,
    eventDate: summary.event_date,
    status: summary.status,
    today: todayIn(),
  });

  const lockedFeatures = FEATURE_KEYS.filter((k) => !features[k].enabled);
  const confirmedPeople = guestStats?.totalAttending ?? summary.guestStats.totalAttending;
  const home = buildHomeSteps({
    agendaCount: summary.agendaCount,
    hasInvitation: summary.hasInvitation,
    guestTotal: summary.guestStats.total,
    invitationsSent: summary.guestStats.invitationsSent,
    confirmedPeople,
    pendingGuests: Math.max(0, summary.guestStats.total - summary.guestStats.confirmed - summary.guestStats.declined),
    rooms: isMini ? [] : summary.rooms,
    confirmedRoomIds: counts.confirmedRoomIds,
    reminderSet: counts.reminderSet,
    checklist: summary.checklistStats,
    photoCount: counts.photoCount,
    greetingCount: counts.greetingCount,
    lockedFeatures,
  });
  const start = firstOpenStep(home.steps);
  const space = storage ? storageBreakdown(storage) : null;

  return (
    <main>
      <div className="cs-page home">
        <EventHeroCard
          coupleNames={summary.couple_names}
          eventDate={summary.event_date}
          startIso={eventStartInstant(
            summary.event_date,
            summary.start_time,
          ).toISOString()}
          endIso={eventEndInstant(
            summary.event_date,
            summary.start_time,
            summary.end_time,
          ).toISOString()}
          startTime={summary.start_time}
          endTime={summary.end_time}
          venueName={summary.venue_name}
          guestCount={summary.guest_count_estimate}
          guestCountUpdatedAt={summary.guest_count_updated_at}
          confirmed={
            guestStats
              ? {
                  people: guestStats.totalAttending,
                  children: guestStats.childrenAttending,
                }
              : null
          }
        />

        {!readOnly ? <ReminderHeadsUpSlot eventId={eventId} /> : null}
        {notices.length > 0 ? (
          <section className="cn-group" aria-label="Новости од салата">
            <h2 className="cn-group-t">Новости од салата</h2>
            {notices.map((n) => (
              <ChangeNotice key={n.section} {...n} />
            ))}
          </section>
        ) : null}

        {guestStats && guestStats.menuRechoose > 0 ? (
          <div
            role="status"
            className="change-box"
            style={{ marginBottom: 16 }}
          >
            <b>{menusChangedText(guestStats.menuRechoose)}</b>{" "}
            <Link href="/couple/guests?menu=none" style={{ color: "#8a6a22" }}>
              Прикажи ги →
            </Link>
          </div>
        ) : null}

        {deadlineText ? (
          <p className="ev-hint" style={{ margin: "0 0 16px" }}>
            {deadlineText}{" "}
            <Link href="/couple/guests" style={{ color: "#8a6a22", fontWeight: 700 }}>
              Гости →
            </Link>
          </p>
        ) : null}

        {miniTables ? (
          <p className="ev-hint" style={{ margin: "0 0 16px" }}>
            {miniTables.tableLabels.length > 0
              ? `Вашите маси во ${miniTables.roomName}: ${miniTables.tableLabels.join(", ")}.`
              : `Сè уште нема доделени маси во ${miniTables.roomName}.`}
          </p>
        ) : null}

        <section className="hd-stats" aria-label="Бројки">
          <div
            className="hd-stat hd-stat-done"
            title="Чекорите 6, 7 и 9 не се бројат: зависат од гостите и пакетот, а не од вашата работа."
          >
            <Icon name="check" />
            <span className="hd-stat-k">Завршени чекори</span>
            <span
              className="hd-stat-v"
              aria-label={`${home.doneCount} од ${home.countedTotal} завршени чекори. Чекорите 6, 7 и 9 не се бројат.`}
            >
              {home.doneCount} / {home.countedTotal}
            </span>
          </div>
          <Link href="/couple/album" className="hd-stat">
            <Icon name="photo" />
            <span className="hd-stat-k">Фотографии</span>
            <span className="hd-stat-v">{counts.photoCount}</span>
          </Link>
          <Link href="/couple/greetings" className="hd-stat">
            <Icon name="gift" />
            <span className="hd-stat-k">Видео-честитки</span>
            <span className="hd-stat-v">{counts.greetingCount}</span>
          </Link>
          {storage && space ? (
            <Link href="/couple/album" className="hd-stat">
              <Icon name="book" />
              <span className="hd-stat-k">Искористен простор</span>
              <span className="hd-stat-v hd-stat-v-sm">
                {formatBytes(space.usedBytes)}
                <small> / {storage.limitBytes === null ? "неограничено" : formatBytes(storage.limitBytes)}</small>
              </span>
            </Link>
          ) : null}
        </section>

        <div className="st-start">
          {/* After the event there is nothing left to organise: what can still be done is to keep it all. */}
          <Link href={readOnly ? COUPLE_DOWNLOADS_HREF : start.href} className="st-btn st-btn-next">
            {readOnly ? "Преземи сè" : start.started ? "Продолжи со организацијата" : "Започни со организацијата"}
          </Link>
          <Link href={THANKS_HREF} className="st-start-link">
            Порака за благодарност →
          </Link>
        </div>

        <section className="hd-steps" aria-labelledby="hd-steps-title">
          <div className="hd-steps-head">
            <h2 id="hd-steps-title">Чекори за вашата организација</h2>
            <div className="hd-progress">
              <span>Напредок: {home.percent}%</span>
              <div
                className="hd-progress-bar"
                role="progressbar"
                aria-label="Напредок"
                aria-valuenow={home.percent}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${home.percent}%` }} />
              </div>
            </div>
          </div>
          <ol className="hd-grid">
            {home.steps.map((step) => (
              <li key={step.key} className={`hd-step${step.done ? " is-done" : step.locked ? " is-locked" : readOnly ? " is-over" : ""}`}>
                <span className="hd-step-n" aria-hidden="true">
                  {step.done ? <Icon name="check" size="sm" /> : step.locked ? <Icon name="lock" size="sm" /> : step.n}
                </span>
                <Icon name={step.icon} size="lg" />
                <h3>
                  <span className="sr-only">Чекор {step.n}: </span>
                  {step.title}
                </h3>
                <p>
                  {step.locked ? "Не е вклучено во вашиот пакет" : step.status}
                  {step.done ? <span className="sr-only"> (завршено)</span> : null}
                </p>
                <Link href={step.href} className="hd-step-btn">
                  {readOnly || step.done === null
                    ? "Отвори"
                    : step.done
                      ? "Измени"
                      : "Започни"}{" "}
                  →
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </main>
  );
}
