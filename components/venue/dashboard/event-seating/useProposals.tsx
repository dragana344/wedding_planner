"use client";

import { useState } from "react";
import { VENUE_TIME_ZONE } from "@/lib/date";
import { FloorPlanCanvas, PX_PER_CM, type CanvasElement } from "../FloorPlanCanvas";
import { fitZoom } from "@/lib/seating/zoom-to-fit";
import {
  MOVABLE_TYPE_COLORS,
  MOVABLE_LABELS,
  TABLE_ROLE_LABELS,
  COUPLE_TABLE_COLOR,
  CREW_TABLE_COLOR,
} from "@/lib/venue/floorplan";
import type { Room, TableType } from "@/lib/venue/rooms";
import type { SeatingProposalView } from "@/lib/seating/types";
import type { ProposalSnapshotElement } from "@/lib/seating/proposals";
import { diffProposalElements } from "@/lib/seating/proposal-diff";
import { errorMessage } from "@/lib/venue/user-error";
import type { SeatingBase } from "./types";

// timeZone and hourCycle are explicit: Node and browsers don't agree on
// mk-MK's default (24h vs AM/PM) or on the local time zone, which breaks
// hydration on this SSR'd proposal summary otherwise.
function formatProposalDate(iso: string): string {
  return new Date(iso).toLocaleString("mk-MK", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: VENUE_TIME_ZONE });
}

/** Project A §5: one line summarising a proposal for either side's list. */
function proposalSummary(p: SeatingProposalView): string {
  const from = p.proposed_by === "venue" ? "Салата" : "Парот";
  if (p.status === "pending") return `${from} испрати распоред на ${formatProposalDate(p.created_at)}.`;
  const who = p.responded_by ? ` (${p.responded_by})` : "";
  if (p.status === "approved") return `Распоред од ${from.toLowerCase()} одобрен${who} на ${formatProposalDate(p.responded_at!)}.`;
  if (p.status === "rejected") {
    const reason = p.note?.trim() ? ` — „${p.note.trim()}“` : "";
    return `Распоред од ${from.toLowerCase()} одбиен${who} на ${formatProposalDate(p.responded_at!)}.${reason}`;
  }
  return `Распоред од ${from.toLowerCase()} од ${formatProposalDate(p.created_at)} (застарен).`;
}

/**
 * Project A §5: the room's send / approve / reject history, shared by both
 * looks. Owns the proposals, what is open in the list (rejecting, the note,
 * the past ones, the before/after previews) and what is loading. `refresh` is
 * the page's reload of layout, history and seats after an approval.
 */
export function useProposals({
  actions,
  eventId,
  roomId,
  setError,
  room,
  tableTypes,
  refresh,
  viewOnly = false,
}: SeatingBase & { room: Room; tableTypes: TableType[]; refresh: () => Promise<void>; viewOnly?: boolean }) {
  const [proposals, setProposals] = useState<SeatingProposalView[]>([]);
  const [isSendingProposal, setIsSendingProposal] = useState(false);
  const [respondingProposalId, setRespondingProposalId] = useState<string | null>(null);
  const [rejectingProposalId, setRejectingProposalId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [showPastProposals, setShowPastProposals] = useState(false);
  // Fix #3: which proposal's before/after preview is expanded, and what's
  // been loaded for it so far — fetched once per proposal, not on every render.
  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [proposalDiffs, setProposalDiffs] = useState<
    Record<string, { before: ProposalSnapshotElement[]; after: ProposalSnapshotElement[] } | "loading" | "error">
  >({});

  async function refreshProposals() {
    if (actions.listProposals) setProposals(await actions.listProposals(eventId, roomId));
  }

  // Project A §5: either side sends its current working copy (couple: draft
  // via actions.confirm; venue: live layout via actions.sendProposal) as a
  // new pending proposal for the other side to review.
  async function handleSendProposal() {
    setError(null);
    setIsSendingProposal(true);
    try {
      if (actions.confirm) {
        await actions.confirm(eventId, roomId);
      } else if (actions.sendProposal) {
        await actions.sendProposal(eventId, roomId);
      }
      await refreshProposals();
    } catch (err) {
      setError(errorMessage(err, "Не успеа испраќањето на распоредот. Обидете се повторно."));
    } finally {
      setIsSendingProposal(false);
    }
  }

  async function handleApproveProposal(proposalId: string) {
    if (!actions.approveProposal) return;
    setError(null);
    setRespondingProposalId(proposalId);
    try {
      await actions.approveProposal(proposalId);
      await refresh();
      await refreshProposals();
    } catch (err) {
      setError(errorMessage(err, "Не успеа одобрувањето на распоредот. Обидете се повторно."));
    } finally {
      setRespondingProposalId(null);
    }
  }

  async function handleRejectProposal(proposalId: string) {
    if (!actions.rejectProposal) return;
    setError(null);
    setRespondingProposalId(proposalId);
    try {
      await actions.rejectProposal(proposalId, rejectNote.trim() || null);
      setRejectingProposalId(null);
      setRejectNote("");
      await refreshProposals();
    } catch (err) {
      setError(errorMessage(err, "Не успеа одбивањето на распоредот. Обидете се повторно."));
    } finally {
      setRespondingProposalId(null);
    }
  }

  async function handleToggleProposalDiff(proposalId: string) {
    if (expandedDiffId === proposalId) {
      setExpandedDiffId(null);
      return;
    }
    setExpandedDiffId(proposalId);
    if (!actions.getProposalDiff || proposalDiffs[proposalId]) return;
    setProposalDiffs((prev) => ({ ...prev, [proposalId]: "loading" }));
    try {
      const diff = await actions.getProposalDiff(proposalId);
      setProposalDiffs((prev) => ({ ...prev, [proposalId]: diff }));
    } catch {
      setProposalDiffs((prev) => ({ ...prev, [proposalId]: "error" }));
    }
  }

  /** Fix #3: a proposal's before/after snapshot rendered as a small, static
   * floor plan — mode="select" with nothing ever in selectedIds means the
   * canvas never starts a drag, so this stays inert regardless of pointer
   * events. Elements that differ from the other side are gold-highlighted. */
  function diffCanvasElements(elements: ProposalSnapshotElement[], highlighted: Set<string>): CanvasElement[] {
    return elements.map((el) => {
      const tableType = el.table_type_id ? tableTypes.find((tt) => tt.id === el.table_type_id) : null;
      const role = el.table_role ?? "guest";
      const shape: "rect" | "circle" =
        el.element_type === "table"
          ? tableType?.shape === "rectangular"
            ? "rect"
            : "circle"
          : el.shape === "round"
            ? "circle"
            : "rect";
      return {
        id: el.id,
        x_cm: el.x_cm,
        y_cm: el.y_cm,
        width_cm: el.width_cm,
        height_cm: el.length_cm,
        color:
          el.element_type === "table" && role === "couple"
            ? COUPLE_TABLE_COLOR
            : el.element_type === "table" && role === "crew"
              ? CREW_TABLE_COLOR
              : MOVABLE_TYPE_COLORS[el.element_type],
        label: el.element_type === "table" && role !== "guest" ? (el.label ?? TABLE_ROLE_LABELS[role]) : (el.label ?? MOVABLE_LABELS[el.element_type]),
        shape,
        rotationDeg: el.rotation_deg,
        locked: true,
        highlighted: highlighted.has(el.id),
        seatCount: el.element_type === "table" ? tableType?.seats : undefined,
      };
    });
  }

  // Project A §5: the room's send/approve/reject history, shared by both looks.
  // Fix #3: a fixed small thumbnail width for the before/after preview panes,
  // whatever the room's actual size — fitZoom already does exactly this for
  // the main canvas, just with a much lower floor than its 0.5 default.
  const diffZoom = fitZoom(room.width_cm, PX_PER_CM, 220, 0.1);

  // Waiting proposals always show; answered/outdated ones collapse behind a
  // toggle so many back-and-forth sends don't grow into a long list.
  const pendingProposals = proposals.filter((p) => p.status === "pending");
  const pastProposals = proposals.filter((p) => p.status !== "pending");
  const proposalList = (list: SeatingProposalView[]) => (
    <ul className="space-y-1.5">
      {list.map((p) => {
        const incoming = !viewOnly && p.status === "pending" && p.proposed_by !== (actions.confirm ? "couple" : "venue");
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200 bg-white p-2 text-sm text-neutral-700">
            <span>{proposalSummary(p)}</span>
            {incoming && actions.approveProposal ? (
              <button
                type="button"
                onClick={() => handleApproveProposal(p.id)}
                disabled={respondingProposalId === p.id}
                className="rounded-full bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Одобри
              </button>
            ) : null}
            {incoming && actions.rejectProposal ? (
              rejectingProposalId === p.id ? (
                <>
                  <input
                    type="text"
                    value={rejectNote}
                    onChange={(e) => setRejectNote(e.target.value)}
                    placeholder="Причина (опционално)"
                    className="rounded-full border border-neutral-200 px-3 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleRejectProposal(p.id)}
                    disabled={respondingProposalId === p.id}
                    className="rounded-full bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Потврди одбивање
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRejectingProposalId(null);
                      setRejectNote("");
                    }}
                    className="text-xs text-neutral-500 underline"
                  >
                    Откажи
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setRejectingProposalId(p.id)}
                  disabled={respondingProposalId === p.id}
                  className="rounded-full border border-neutral-200 px-3 py-1 text-xs font-medium text-neutral-700 hover:border-red-400 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Одбиј
                </button>
              )
            ) : null}
            {actions.getProposalDiff ? (
              <button
                type="button"
                onClick={() => handleToggleProposalDiff(p.id)}
                aria-expanded={expandedDiffId === p.id}
                className="rounded-full border border-neutral-200 px-3 py-1 text-xs font-medium text-neutral-700 hover:border-lilac-dark hover:text-lilac-dark"
              >
                {expandedDiffId === p.id ? "Сокриј промени" : "Прегледај промени"}
              </button>
            ) : null}
            {expandedDiffId === p.id ? (
              <div className="w-full">
                {proposalDiffs[p.id] === "loading" ? (
                  <p className="text-xs text-neutral-500">Се вчитува...</p>
                ) : proposalDiffs[p.id] === "error" ? (
                  <p className="text-xs text-red-600">Не успеа вчитувањето на промените.</p>
                ) : proposalDiffs[p.id] ? (
                  (() => {
                    const diff = proposalDiffs[p.id] as { before: ProposalSnapshotElement[]; after: ProposalSnapshotElement[] };
                    const { beforeHighlighted, afterHighlighted } = diffProposalElements(diff.before, diff.after);
                    const panes = [
                      ["Пред", diff.before, beforeHighlighted],
                      ["Предложено", diff.after, afterHighlighted],
                    ] as const;
                    return (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {panes.map(([title, elements, highlighted]) => (
                          <div key={title} className="rounded-xl border border-neutral-200 bg-neutral-50 p-2">
                            <p className="mb-1 text-xs font-medium text-neutral-500">{title}</p>
                            <FloorPlanCanvas
                              widthCm={room.width_cm}
                              heightCm={room.height_cm}
                              elements={diffCanvasElements(elements, highlighted)}
                              selectedElementId={null}
                              onSelect={() => {}}
                              onMoveEnd={() => {}}
                              onResizeEnd={() => {}}
                              onRotateEnd={() => {}}
                              onDelete={() => {}}
                              mode="select"
                              selectedIds={[]}
                              zoom={diffZoom}
                            />
                          </div>
                        ))}
                      </div>
                    );
                  })()
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
  const proposalItems =
    actions.listProposals && proposals.length > 0 ? (
      <div className="space-y-1.5">
        {pendingProposals.length > 0 ? proposalList(pendingProposals) : null}
        {pastProposals.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => setShowPastProposals((v) => !v)}
              aria-expanded={showPastProposals}
              className="text-xs font-medium text-neutral-500 underline hover:text-neutral-800"
            >
              {showPastProposals ? "Сокриј историја на промени" : `Историја на промени (${pastProposals.length})`}
            </button>
            {showPastProposals ? proposalList(pastProposals) : null}
          </>
        ) : null}
      </div>
    ) : null;

  return {
    /** The list of waiting and past proposals, or null when there is nothing to show. */
    items: proposalItems,
    refreshProposals,
    send: handleSendProposal,
    isSending: isSendingProposal,
    sendLabel: isSendingProposal ? "Се испраќа..." : actions.confirm ? "Испрати распоред на локалот" : "Испрати распоред на парот",
  };
}
