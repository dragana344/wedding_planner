import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

// Group E decisions 1 and 4: the admin venue page's billing card and
// restriction picker.

type Result = { ok: boolean; data?: unknown; error?: string };
const actions = vi.hoisted(() => {
  const ok = (data: unknown = null) => vi.fn<(input: unknown) => Promise<Result>>(async () => ({ ok: true, data }));
  return {
    setVenueBilling: ok(),
    addVenuePayment: ok({ id: "p9" }),
    updateVenuePayment: ok(),
    deleteVenuePayment: ok(),
    setVenueRestriction: ok(),
  };
});
vi.mock("@/app/admin/(panel)/venues/actions", () => actions);
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

import { VenueBillingPanel } from "@/components/admin/VenueBillingPanel";
import { VenueRestrictionPanel } from "@/components/admin/VenueRestrictionPanel";
import { billingStatus, defaultPaymentPeriod } from "@/lib/admin/billing";

const VENUE = "11111111-1111-4111-8111-111111111111";
const payments = [
  { id: "p1", receivedOn: "2026-12-01", amount: 1500, periodFrom: "2026-12-01", periodTo: "2026-12-31", note: "уплата", createdAt: "2026-12-01T10:00:00Z" },
];

beforeEach(() => {
  Object.values(actions).forEach((a) => a.mockClear());
  refresh.mockClear();
  vi.restoreAllMocks();
});

describe("billingStatus / defaultPaymentPeriod", () => {
  it("no date is not overdue; past is overdue; within 7 days is soon", () => {
    expect(billingStatus(null, "2026-12-02")).toBe("none");
    expect(billingStatus("2026-12-01", "2026-12-02")).toBe("overdue");
    expect(billingStatus("2026-12-02", "2026-12-02")).toBe("soon");
    expect(billingStatus("2026-12-09", "2026-12-02")).toBe("soon");
    expect(billingStatus("2026-12-10", "2026-12-02")).toBe("paid");
  });
  it("a new payment's period follows paid-until, one month or one year long", () => {
    expect(defaultPaymentPeriod("2026-12-31", "monthly", "2026-12-02")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(defaultPaymentPeriod("2026-12-31", "yearly", "2026-12-02")).toEqual({ from: "2027-01-01", to: "2027-12-31" });
    expect(defaultPaymentPeriod(null, "monthly", "2026-12-02")).toEqual({ from: "2026-12-02", to: "2027-01-01" });
    expect(defaultPaymentPeriod("2026-10-31", "monthly", "2026-12-02")).toEqual({ from: "2026-12-02", to: "2027-01-01" });
  });
});

describe("VenueBillingPanel", () => {
  it("shows the status, paid-until (dd.mm.yyyy) and the payments", () => {
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil="2026-12-31" payments={payments} today="2026-12-28" />);
    expect(screen.getByText("Наскоро истекува")).toBeInTheDocument();
    expect(screen.getByText("Платено до 31.12.2026")).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /01\.12\.2026/ });
    expect(row).toHaveTextContent("1.500 ден");
    expect(row).toHaveTextContent("01.12.2026 – 31.12.2026");
    expect(row).toHaveTextContent("уплата");
  });

  it("no paid-until yet: says no payment is recorded (not overdue)", () => {
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil={null} payments={[]} today="2026-12-02" />);
    expect(screen.getByText("Нема евидентирано плаќање")).toBeInTheDocument();
    expect(screen.queryByText("Задоцнето")).toBeNull();
    expect(screen.getByText("Нема евидентирани плаќања.")).toBeInTheDocument();
  });

  it("saves the period and paid-until", async () => {
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil={null} payments={[]} today="2026-12-02" />);
    fireEvent.change(screen.getByLabelText("Период на плаќање"), { target: { value: "yearly" } });
    fireEvent.change(screen.getByLabelText("Платено до"), { target: { value: "2027-06-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(actions.setVenueBilling).toHaveBeenCalledWith({ venueId: VENUE, billingPeriod: "yearly", paidUntil: "2027-06-30" }));
    expect(refresh).toHaveBeenCalled();
  });

  // Review fix: after a refresh (a payment moved paid-until) the form shows
  // the new date, and saving only the period never writes the old date back.
  it("follows a refreshed paid-until and sends it only when the admin changed it", async () => {
    const { rerender } = render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil="2026-12-31" payments={payments} today="2026-12-28" />);
    rerender(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil="2027-01-31" payments={payments} today="2026-12-28" />);
    expect(screen.getByLabelText("Платено до")).toHaveValue("2027-01-31");
    fireEvent.change(screen.getByLabelText("Период на плаќање"), { target: { value: "yearly" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Зачувај" })[0]);
    await waitFor(() => expect(actions.setVenueBilling).toHaveBeenCalledWith({ venueId: VENUE, billingPeriod: "yearly" }));
    // The refresh brings the saved values: the form starts over and still says it saved.
    rerender(<VenueBillingPanel venueId={VENUE} billingPeriod="yearly" paidUntil="2027-01-31" payments={payments} today="2026-12-28" />);
    expect(screen.getByText("Зачувано.")).toBeInTheDocument();
    expect(screen.getByLabelText("Период на плаќање")).toHaveValue("yearly");

    fireEvent.change(screen.getByLabelText("Платено до"), { target: { value: "" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Зачувај" })[0]);
    await waitFor(() => expect(actions.setVenueBilling).toHaveBeenLastCalledWith({ venueId: VENUE, billingPeriod: "yearly", paidUntil: null }));
  });

  it("adds a payment with the period prefilled after paid-until", async () => {
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil="2026-12-31" payments={payments} today="2026-12-28" />);
    fireEvent.click(screen.getByRole("button", { name: "Додај плаќање" }));
    expect(screen.getByLabelText("Период од")).toHaveValue("2027-01-01");
    expect(screen.getByLabelText("Период до")).toHaveValue("2027-01-31");
    fireEvent.change(screen.getByLabelText("Износ (ден)"), { target: { value: "1500" } });
    fireEvent.change(screen.getByLabelText("Белешка"), { target: { value: "готовина" } });
    fireEvent.click(screen.getByRole("button", { name: "Додај плаќање" }));
    await waitFor(() =>
      expect(actions.addVenuePayment).toHaveBeenCalledWith({
        venueId: VENUE,
        receivedOn: "2026-12-28",
        amount: 1500,
        periodFrom: "2027-01-01",
        periodTo: "2027-01-31",
        note: "готовина",
      }),
    );
  });

  it("shows the action's refusal", async () => {
    actions.addVenuePayment.mockResolvedValueOnce({ ok: false, error: "Износот мора да е поголем од 0." });
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil={null} payments={[]} today="2026-12-02" />);
    fireEvent.click(screen.getByRole("button", { name: "Додај плаќање" }));
    fireEvent.change(screen.getByLabelText("Износ (ден)"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Додај плаќање" }));
    expect(await screen.findByText("Износот мора да е поголем од 0.")).toBeInTheDocument();
  });

  it("edits a payment", async () => {
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil="2026-12-31" payments={payments} today="2026-12-28" />);
    fireEvent.click(screen.getByRole("button", { name: "Измени" }));
    fireEvent.change(screen.getByLabelText("Износ (ден)"), { target: { value: "1600" } });
    // The first "Зачувај" is the billing settings form's; the second, the edited row's.
    fireEvent.click(screen.getAllByRole("button", { name: "Зачувај" })[1]);
    await waitFor(() => expect(actions.updateVenuePayment).toHaveBeenCalledWith(expect.objectContaining({ venueId: VENUE, paymentId: "p1", amount: 1600 })));
  });

  it("asks before deleting a payment and does nothing when cancelled", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<VenueBillingPanel venueId={VENUE} billingPeriod="monthly" paidUntil="2026-12-31" payments={payments} today="2026-12-28" />);
    fireEvent.click(screen.getByRole("button", { name: "Избриши" }));
    expect(confirm).toHaveBeenCalledWith("Да се избрише плаќањето од 1.500 ден (01.12.2026)? „Платено до“ се враќа на последното преостанато плаќање.");
    expect(actions.deleteVenuePayment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Избриши" }));
    await waitFor(() => expect(actions.deleteVenuePayment).toHaveBeenCalledWith({ venueId: VENUE, paymentId: "p1" }));
  });
});

describe("VenueRestrictionPanel", () => {
  it("shows the current level and labels the reason as seen by the venue", () => {
    render(<VenueRestrictionPanel venueId={VENUE} level="warning" reason="Доцни ноември" restrictedAt="2026-12-01T10:00:00Z" />);
    expect(screen.getByText(/Сега:/)).toHaveTextContent("Сега: Предупредување од 01.12.2026 — Доцни ноември");
    expect(screen.getByLabelText(/Причината ја гледа локалот/)).toHaveValue("Доцни ноември");
  });

  it("a warning needs no reason and no confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm");
    render(<VenueRestrictionPanel venueId={VENUE} level="none" reason={null} restrictedAt={null} />);
    expect(screen.queryByLabelText(/Причината ја гледа локалот/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /Предупредување/ }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(actions.setVenueRestriction).toHaveBeenCalledWith({ venueId: VENUE, level: "warning", reason: "" }));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("read-only and blocked need a reason and a confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<VenueRestrictionPanel venueId={VENUE} level="none" reason={null} restrictedAt={null} />);
    fireEvent.click(screen.getByRole("radio", { name: /Само за читање/ }));
    const save = screen.getByRole("button", { name: "Зачувај" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Причината ја гледа локалот/), { target: { value: "Неплатено" } });
    fireEvent.click(save);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(actions.setVenueRestriction).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(actions.setVenueRestriction).toHaveBeenCalledWith({ venueId: VENUE, level: "read_only", reason: "Неплатено" }));
    expect(await screen.findByText("Зачувано.")).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it("lifting the restriction sends no reason", async () => {
    render(<VenueRestrictionPanel venueId={VENUE} level="blocked" reason="Неплатено" restrictedAt="2026-12-01T10:00:00Z" />);
    fireEvent.click(screen.getByRole("radio", { name: /Без ограничување/ }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await waitFor(() => expect(actions.setVenueRestriction).toHaveBeenCalledWith({ venueId: VENUE, level: "none", reason: "" }));
  });

  it("shows the action's refusal", async () => {
    actions.setVenueRestriction.mockResolvedValueOnce({ ok: false, error: "Локалот не постои." });
    render(<VenueRestrictionPanel venueId={VENUE} level="none" reason={null} restrictedAt={null} />);
    fireEvent.click(screen.getByRole("radio", { name: /Предупредување/ }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    expect(await screen.findByText("Локалот не постои.")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Ниво на ограничување" })).getAllByRole("radio")).toHaveLength(4);
  });
});
