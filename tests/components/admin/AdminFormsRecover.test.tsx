import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// T1.5: an admin form whose request never gets an answer says so and can be
// used again; what it shows afterwards is what the server has.

type Result = { ok: true; data: unknown } | { ok: false; error: string };
const { act, actionsOf } = vi.hoisted(() => {
  const act = vi.fn<(name: string, input: unknown) => Promise<Result>>();
  return { act, actionsOf: (names: string[]) => Object.fromEntries(names.map((n) => [n, (input: unknown) => act(n, input)])) };
});
vi.mock("@/app/admin/(panel)/support/actions", () => actionsOf(["commentOnAdminTask", "createAdminTask", "deleteAdminTask", "setAdminTaskStatus"]));
vi.mock("@/app/admin/(panel)/events/actions", () =>
  actionsOf(["updateEvent", "saveEventOverride", "unlockCoupleLogin", "regenerateCouplePassword", "resetOrganizerPassword", "extendCoupleAccess"]),
);
vi.mock("@/app/admin/(panel)/venues/actions", () =>
  actionsOf([
    "renameVenue", "setVenuePlan", "saveVenueOverride", "signOutStaff", "resetManagerPassword", "deleteVenue", "scheduleVenueDeletion",
    "cancelVenueDeletion", "addVenuePayment", "deleteVenuePayment", "setVenueBilling", "updateVenuePayment", "setVenueRestriction",
  ]),
);
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { CreateAdminTaskForm } from "@/components/admin/AdminTasks";
import { ActionButton } from "@/components/admin/ActionButton";
import { EventAdminPanels } from "@/components/admin/EventAdminPanels";
import { VenueAdminPanels } from "@/components/admin/VenueAdminPanels";
import { VenueRestrictionPanel } from "@/components/admin/VenueRestrictionPanel";
import { FeatureOverridesEditor } from "@/components/admin/FeatureOverridesEditor";
import { FEATURES, type FeatureMap } from "@/lib/entitlements/features";
import { REQUEST_FAILED } from "@/components/admin/attempt";

const features = Object.fromEntries(FEATURES.map((f) => [f.key, { enabled: true, limit: null }])) as unknown as FeatureMap;
const event = {
  id: "e1", venueId: "v1", venueName: "Сала", date: "2099-06-01", startTime: "18:00:00", endTime: "23:00:00", coupleNames: "Ана и Марко", status: "confirmed",
  type: "wedding", guestEstimate: 100, accessUntil: null, accessExtendedUntil: null as string | null, personalDataErasedAt: null as string | null,
};
const organizers = [{ id: "o1", fullName: "Кума Кумова", username: "kuma", lockedUntil: null }];

beforeEach(() => {
  act.mockReset();
  act.mockResolvedValue({ ok: true, data: null });
  router.push.mockClear();
  router.refresh.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("a request without an answer", () => {
  it("new task: the form is usable again", async () => {
    act.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<CreateAdminTaskForm admins={[]} />);
    fireEvent.click(screen.getByRole("button", { name: /Нова задача/ }));
    fireEvent.change(screen.getByLabelText(/Наслов/), { target: { value: "Задача" } });
    fireEvent.click(screen.getByRole("button", { name: "Испрати задача" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(REQUEST_FAILED);
    await waitFor(() => expect(screen.getByRole("button", { name: "Испрати задача" })).toBeEnabled());
    expect(screen.getByLabelText(/Наслов/)).toHaveValue("Задача");
  });

  it("a single button", async () => {
    render(<ActionButton label="Одјави" action={() => Promise.reject(new Error("x"))} />);
    fireEvent.click(screen.getByRole("button", { name: "Одјави" }));
    expect(await screen.findByText(REQUEST_FAILED)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Одјави" })).toBeEnabled());
  });

  it("the event's own form", async () => {
    act.mockRejectedValueOnce(new Error("x"));
    render(<EventAdminPanels event={event} overrides={[]} features={features} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Зачувај" })[0]);
    expect(await screen.findByText(REQUEST_FAILED)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Зачувај" })[0]).toBeEnabled());
  });
});

it("new task: files over 4 MB together are refused before anything is sent", () => {
  render(<CreateAdminTaskForm admins={[]} />);
  fireEvent.click(screen.getByRole("button", { name: /Нова задача/ }));
  fireEvent.change(screen.getByLabelText(/Наслов/), { target: { value: "Задача" } });
  const big = (name: string) => new File([new Uint8Array(3 * 1024 * 1024)], name, { type: "image/jpeg" });
  fireEvent.change(screen.getByLabelText(/Прилози/), { target: { files: [big("a.jpg"), big("b.jpg")] } });
  expect(screen.getByRole("alert")).toHaveTextContent("4 MB");
  fireEvent.click(screen.getByRole("button", { name: "Испрати задача" }));
  expect(act).not.toHaveBeenCalled();
});

describe("the event's access panel", () => {
  it("resets one organizer's password and shows it once", async () => {
    act.mockResolvedValueOnce({ ok: true, data: { password: "nova-lozinka" } });
    render(<EventAdminPanels event={event} overrides={[]} features={features} organizers={organizers} />);
    fireEvent.click(screen.getByRole("button", { name: "Нова лозинка за Кума Кумова" }));
    expect(await screen.findByText("nova-lozinka")).toBeInTheDocument();
    expect(act).toHaveBeenCalledWith("resetOrganizerPassword", { eventId: "e1", organizerId: "o1" });
  });

  it("offers no login tools once the personal data is erased", () => {
    render(<EventAdminPanels event={{ ...event, personalDataErasedAt: "2026-01-01T00:00:00Z" }} overrides={[]} features={features} />);
    expect(screen.getByText("Личните податоци на настанот се избришани.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /лозинка|Отклучи/ })).toBeNull();
  });

  it("shows the extension the server has, also after it was dropped there", () => {
    const { rerender } = render(<EventAdminPanels event={{ ...event, accessExtendedUntil: "2100-05-05" }} overrides={[]} features={features} />);
    expect(screen.getByRole("button", { name: "Врати стандарден рок" })).toBeInTheDocument();
    rerender(<EventAdminPanels event={event} overrides={[]} features={features} />);
    expect(screen.queryByRole("button", { name: "Врати стандарден рок" })).toBeNull();
  });
});

it("the venue's login shows the Skopje day of the last sign-in", () => {
  const venue = {
    id: "v1", name: "Сала", planId: "p1", planName: "Основен", createdAt: "2026-01-01", staffCount: 1, eventCount: 0, lastSignInAt: null, blockedAt: null,
    blockedReason: null, restriction: "none", restrictionReason: null, restrictedAt: null, billingPeriod: "monthly", paidUntil: null, payments: [],
    deletionScheduledFor: null, staff: [{ userId: "u1", email: "sala@test.mk", lastSignInAt: "2026-12-19T23:30:00Z" }], managers: [], rooms: [], events: [],
  } as unknown as Parameters<typeof VenueAdminPanels>[0]["venue"];
  render(<VenueAdminPanels venue={venue} plans={[]} overrides={[]} features={features} today="2026-12-20" />);
  expect(screen.getByRole("cell", { name: "20.12.2026" })).toBeInTheDocument();
});

describe("the venue's plan", () => {
  const venue = {
    id: "v1", name: "Сала", planId: "p1", planName: "Основен", createdAt: "2026-01-01", staffCount: 0, eventCount: 0, lastSignInAt: null, blockedAt: null,
    blockedReason: null, restriction: "none", restrictionReason: null, restrictedAt: null, billingPeriod: "monthly", paidUntil: null, payments: [],
    deletionScheduledFor: null, staff: [], managers: [], rooms: [], events: [],
  } as unknown as Parameters<typeof VenueAdminPanels>[0]["venue"];
  const on = { enabled: true, limit: null };
  const plans = [
    { id: "p1", name: "Основен", description: "До 2 простории.", features: { reports: on, max_rooms: { enabled: true, limit: 2 } } },
    { id: "p2", name: "Премиум", description: null, features: { reports: { enabled: false, limit: null }, max_rooms: { enabled: true, limit: 1 } } },
    { id: "p3", name: "Про", description: null, features: { reports: on, max_rooms: on } },
  ];
  const show = () => render(<VenueAdminPanels venue={venue} plans={plans} overrides={[]} features={features} today="2026-12-19" />);
  const select = () => document.querySelector<HTMLSelectElement>("#venue-plan")!;

  it("is asked first, and a refusal shows the plan the venue still has", async () => {
    show();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.change(select(), { target: { value: "p2" } });
    expect(act).not.toHaveBeenCalled();
    expect(select()).toHaveValue("p1");

    act.mockResolvedValueOnce({ ok: false, error: "Нивото не постои." });
    fireEvent.change(select(), { target: { value: "p2" } });
    expect(await screen.findByText("Нивото не постои.")).toBeInTheDocument();
    expect(select()).toHaveValue("p1");
  });

  it("T3.1: the question names what the venue loses, and says so when it loses nothing", () => {
    show();
    const label = (key: string) => FEATURES.find((f) => f.key === key)!.label;
    vi.mocked(window.confirm).mockReturnValue(false);
    fireEvent.change(select(), { target: { value: "p2" } });
    const worse = vi.mocked(window.confirm).mock.lastCall![0]!;
    expect(worse).toContain("Губи: ");
    expect(worse).toContain(label("reports"));
    expect(worse).toContain(`${label("max_rooms")} (2 → 1)`);
    fireEvent.change(select(), { target: { value: "p3" } });
    const better = vi.mocked(window.confirm).mock.lastCall![0]!;
    expect(better).not.toContain("Губи");
    expect(better).toContain("Не губи ниту една функција.");
  });
});

it("lifting a restriction forgets its reason", async () => {
  render(<VenueRestrictionPanel venueId="v1" level="blocked" reason="Неплатено" restrictedAt="2026-12-01T10:00:00Z" />);
  fireEvent.click(screen.getByRole("radio", { name: /нормално/ }));
  fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
  await screen.findByText("Зачувано.");
  fireEvent.click(screen.getByRole("radio", { name: /не можат ништо/ }));
  expect(screen.getByLabelText(/Причината/)).toHaveValue("");
});

it("without an exception there is no note to keep, and the editor says so", async () => {
  const onSave = vi.fn(async () => ({ ok: true as const, data: null }));
  render(
    <FeatureOverridesEditor
      scope="venue"
      features={features}
      overrides={[{ featureKey: "seating", enabled: true, limitOverride: false, limitValue: null, note: "договор" }]}
      onSave={onSave}
    />,
  );
  const label = FEATURES.find((f) => f.key === "seating")!.label;
  expect(screen.getByLabelText(`Белешка за ${label}`)).toHaveValue("договор");
  fireEvent.change(screen.getByRole("combobox", { name: label }), { target: { value: "inherit" } });
  expect(screen.queryByLabelText(`Белешка за ${label}`)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: `Зачувај ${label}` }));
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ enabled: null, limitOverride: false, note: null })));
  expect(await screen.findByText("Важи нивото, без исклучок.")).toBeInTheDocument();
});
