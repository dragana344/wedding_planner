import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SupportTicketList } from "@/components/support/SupportTicketList";
import { ThreadMessages } from "@/components/support/ThreadMessages";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

// Sent half an hour after midnight in Skopje, when it is still "yesterday" in UTC.
const JUST_AFTER_MIDNIGHT = "2026-12-19T23:30:00Z";

describe("the day a support message was sent", () => {
  it("the list shows the Skopje day, as short digits that stay on one line", () => {
    const ticket = {
      id: "t1", venueId: "v1", eventId: null, submittedBy: "venue", name: "Марко", problem: "Доцни уплата", description: "Опис", status: "in_progress",
      routedTo: "admin", requesterUnread: false, lastMessageAt: JUST_AFTER_MIDNIGHT, resolvedAt: null, createdAt: JUST_AFTER_MIDNIGHT,
    };
    render(<SupportTicketList endpoint="/api/venue/support" tickets={[ticket as never]} onTicketChange={vi.fn()} />);
    expect(screen.getByRole("cell", { name: "20.12.2026" })).toBeInTheDocument();
  });

  it("the conversation takes the day and the hour from the same clock", () => {
    render(<ThreadMessages empty="Нема пораки." entries={[{ id: "m1", mine: true, author: "Марко", body: "Здраво", createdAt: JUST_AFTER_MIDNIGHT }]} />);
    expect(screen.getByText("Здраво").closest("li")).toHaveTextContent("Марко · 20 декември 2026 00:30");
  });
});
