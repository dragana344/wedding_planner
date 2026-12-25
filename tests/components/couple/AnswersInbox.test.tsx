import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { AnswersInbox } from "@/components/couple/guests/AnswersInbox";
import { CoupleAnswerForm, AnswerHistory } from "@/components/couple/guests/GuestAnswers";
import { GuestsClient } from "@/components/couple/GuestsClient";
import type { Guest, GuestStats } from "@/lib/couple/guests";
import type { InboxAnswer } from "@/lib/couple/rsvp-answer-view";

// Group B task 1 (0179): the couple's "Одговори" inbox, "Да се провери",
// typing in a phone answer and the answer history.

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "g1", event_id: "e1", full_name: "Ана Петровска", phone: null, party_size: 2, rsvp_status: "invited", notes: null, side: null,
    invite_token: "tok-g1-xxxxxxxxxxxxxxxxxx", email: null, children_count: 0, menu_counts: {}, allergies: null, rsvp_comment: null,
    invitation_sent_at: null, invitation_channel: null, ...overrides,
  };
}

function makeAnswer(overrides: Partial<InboxAnswer> = {}): InboxAnswer {
  return {
    id: "a1", createdAt: "2027-05-01T10:00:00Z", source: "shared", fullName: "Ana Petrovska", phone: null, status: "confirmed", partySize: 4,
    childrenCount: 0, menuCounts: {}, allergies: null, comment: null, householdNames: [], match: "review", reviewState: "pending",
    guestId: null, guestName: null, invitedPartySize: null, before: null, after: null, suggestions: [], ...overrides,
  };
}

const stats: GuestStats = {
  total: 2, confirmed: 0, declined: 0, pending: 0, invited: 2, later: 0, totalAttending: 0, childrenAttending: 0, noMeal: 0, menuRechoose: 0, menus: [], notDone: [],
  invitationsSent: 0, allergyNotes: [],
};

const guests = [makeGuest(), makeGuest({ id: "g2", full_name: "Марко Илиевски" })];

function respond(...bodies: unknown[]) {
  const fn = vi.fn();
  for (const b of bodies) fn.mockResolvedValueOnce({ ok: true, json: async () => b });
  global.fetch = fn;
  return fn;
}

describe("AnswersInbox", () => {
  it("0180: explains an answer that waits because the guest limit was reached", async () => {
    respond({ answers: [makeAnswer({ reviewReason: "guest_limit" })], pending: 1 });
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    expect(await screen.findByText("Лимитот на гости е достигнат - гостинот не можеше да се додаде.")).toBeInTheDocument();
  });

  it("shows 'Да се провери' on top with the likely guest first, and applies the answer to the chosen guest", async () => {
    const pending = makeAnswer({ suggestions: [{ id: "g1", fullName: "Ана Петровска" }] });
    const applied = makeAnswer({
      id: "a0", fullName: "Марко Илиевски", match: "exact", reviewState: "none", guestId: "g2", guestName: "Марко Илиевски", partySize: 4, invitedPartySize: 2,
      before: { status: "confirmed", party_size: 2, children_count: 0, menu_counts: {}, allergies: null, household_names: [] },
      after: { status: "confirmed", party_size: 4, children_count: 0, menu_counts: {}, allergies: null, household_names: [] },
    });
    const updated = makeGuest({ rsvp_status: "confirmed", party_size: 4 });
    const fetchMock = respond(
      { answers: [pending, applied], pending: 1 },
      { ok: true, guest: updated },
      { answers: [{ ...pending, reviewState: "applied", guestId: "g1", guestName: "Ана Петровска" }, applied], pending: 0 },
    );
    const onGuestChanged = vi.fn();
    const onPendingChange = vi.fn();
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={onGuestChanged} onPendingChange={onPendingChange} />);

    expect(await screen.findByRole("heading", { name: "Да се провери (1)" })).toBeInTheDocument();
    expect(onPendingChange).toHaveBeenCalledWith(1);
    // The applied answer shows what it changed and that it is over the invited number.
    expect(screen.getByText("2 → 4 лица")).toBeInTheDocument();
    expect(screen.getByText("+2 над поканетите")).toBeInTheDocument();

    const select = screen.getByLabelText("Чиј е одговорот од Ana Petrovska") as HTMLSelectElement;
    expect(select.value).toBe("g1");
    const groups = within(select).getAllByRole("group");
    expect(groups[0]).toHaveAttribute("label", "Најверојатно");
    fireEvent.click(screen.getByRole("button", { name: "Потврди" }));

    await waitFor(() => expect(onGuestChanged).toHaveBeenCalledWith(updated));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/couple/rsvp-answers/a1");
    expect(JSON.parse(init.body)).toEqual({ action: "guest", guest_id: "g1" });
    await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(0));
    expect(screen.queryByRole("heading", { name: /Да се провери/ })).not.toBeInTheDocument();
  });

  it("0184: a guest with a newer answer - the couple picks 'Примени го сепак' or 'Само поврзи'", async () => {
    const pending = makeAnswer({ suggestions: [{ id: "g1", fullName: "Ана Петровска" }] });
    const fetchMock = respond({ answers: [pending], pending: 1 });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Овој гостин има понов одговор (02.05 12:30).", conflict: { newer_at: "x" } }) });
    const onGuestChanged = vi.fn();
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={onGuestChanged} onPendingChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Потврди" }));
    expect(await screen.findByText("Овој гостин има понов одговор (02.05 12:30).")).toBeInTheDocument();
    expect(onGuestChanged).not.toHaveBeenCalled();

    const linked = makeGuest({ rsvp_status: "declined" });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, guest: linked }) });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ answers: [{ ...pending, reviewState: "linked", guestId: "g1", guestName: "Ана Петровска" }], pending: 0 }) });
    fireEvent.click(screen.getByRole("button", { name: "Само поврзи" }));
    await waitFor(() => expect(onGuestChanged).toHaveBeenCalledWith(linked));
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ action: "guest", guest_id: "g1", mode: "link" });
    expect(await screen.findByText("Само поврзано - бројките не се сменети")).toBeInTheDocument();
  });

  it("'Нов гостин' and 'Игнорирај' send their own action; a server error is shown", async () => {
    // A name that is not on the list: one that is gets a question first.
    const fetchMock = respond({ answers: [makeAnswer({ fullName: "Сашка" })], pending: 1 });
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Овој одговор е веќе решен." }) });
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Нов гостин" }));
    expect(await screen.findByText("Овој одговор е веќе решен.")).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: "new" });

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, guest: null }) });
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ answers: [], pending: 0 }) });
    fireEvent.click(screen.getByRole("button", { name: "Игнорирај" }));
    await waitFor(() => expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ action: "ignore" }));
    expect(await screen.findByText("Сè уште нема одговори.")).toBeInTheDocument();
  });

  it("marks a guest the shared link created", async () => {
    respond({ answers: [makeAnswer({ match: "new", reviewState: "none", guestId: "g9", guestName: "Петар Нов", fullName: "Петар Нов" })], pending: 0 });
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    expect(await screen.findByText("нов гостин од линкот")).toBeInTheDocument();
  });

  it("marks a guest the couple added with 'Нов гостин' (applied, nothing before), not one they matched to a listed guest", async () => {
    const after = { status: "confirmed" as const, party_size: 1, children_count: 0, menu_counts: {}, allergies: null, household_names: [] };
    const added = makeAnswer({ id: "n1", fullName: "Нова Гостинка", reviewState: "applied", guestId: "g9", guestName: "Нова Гостинка", before: null, after });
    const matched = makeAnswer({ id: "m1", reviewState: "applied", guestId: "g1", guestName: "Ана Петровска", before: after, after });
    respond({ answers: [added, matched], pending: 0 });
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    expect(await screen.findAllByText("нов гостин од линкот")).toHaveLength(1);
    expect(screen.getByText("нов гостин од линкот").closest("p")).toHaveTextContent("Нова Гостинка");
  });

  const NOT_LISTED = "Ова име не е на листата. Ако е запишано поинаку, изберете го гостинот во „Ова е“, а ако не е, додајте го како нов гостин.";

  it("lists a surname-only likeness without preselecting it, and asks before adding a second guest of the same name", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const fetchMock = respond({
      answers: [
        makeAnswer({ id: "w1", fullName: "Марко Петровски", suggestions: [{ id: "x1", fullName: "Петар Петровски" }] }),
        makeAnswer({ id: "w2", fullName: "Јана Н.", suggestions: [{ id: "x2", fullName: "Јана Н." }] }),
      ],
      pending: 2,
    });
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    expect(await screen.findByLabelText("Чиј е одговорот од Марко Петровски")).toHaveValue("");
    expect(screen.getAllByRole("button", { name: "Потврди" })[0]).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "Нов гостин" })[1]);
    expect(confirm).toHaveBeenCalledWith("„Јана Н.“ веќе е на листата. Сепак да додадете нов гостин?");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  it("explains a name that is not on the list; not when there is a likely guest or another reason", async () => {
    respond({
      answers: [
        makeAnswer({ id: "u1", fullName: "Сашка" }),
        makeAnswer({ id: "s1", suggestions: [{ id: "g1", fullName: "Ана Петровска" }] }),
        makeAnswer({ id: "l1", fullName: "Стар Одговор", reviewReason: "guest_limit" }),
      ],
      pending: 3,
    });
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    expect(await screen.findByText("Изберете го гостинот, додајте го како нов или игнорирајте.")).toBeInTheDocument();
    expect(screen.getAllByText(NOT_LISTED)).toHaveLength(1);
    expect(screen.getByText(NOT_LISTED).closest(".ca-pending")).toHaveTextContent("Сашка");
  });

  it("the same person twice: after one is added, the other card has that guest chosen", async () => {
    const first = makeAnswer({ id: "t1", fullName: "Никола" });
    const second = makeAnswer({ id: "t2", fullName: "Никола" });
    const nikola = makeGuest({ id: "g7", full_name: "Никола" });
    const fetchMock = respond(
      { answers: [first, second], pending: 2 },
      { ok: true, guest: nikola },
      { answers: [{ ...second, suggestions: [{ id: "g7", fullName: "Никола" }] }], pending: 1 },
    );
    render(<AnswersInbox guests={guests} menus={[]} onGuestChanged={vi.fn()} onPendingChange={vi.fn()} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Нов гостин" }))[0]);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Да се провери (1)" })).toBeInTheDocument());
    expect(fetchMock.mock.calls[1][0]).toBe("/api/couple/rsvp-answers/t1");
    expect(screen.getByLabelText("Чиј е одговорот од Никола")).toHaveValue("g7");
    expect(screen.getByRole("button", { name: "Потврди" })).toBeEnabled();
  });
});

describe("GuestsClient answers tab", () => {
  it("the same person twice: adding both quickly still asks, before the inbox has loaded again", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const twice = [makeAnswer({ id: "t1", fullName: "Никола" }), makeAnswer({ id: "t2", fullName: "Никола" })];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return { ok: true, json: async () => ({ ok: true, guest: makeGuest({ id: "g7", full_name: "Никола" }) }) };
      // The first load answers; the one after the first card is resolved stays on its way.
      if (url === "/api/couple/rsvp-answers" && inboxLoads++ > 0) return new Promise(() => {});
      return { ok: true, json: async () => (url === "/api/couple/rsvp-answers" ? { answers: twice, pending: 2 } : { stats }) };
    });
    let inboxLoads = 0;
    global.fetch = fetchMock as unknown as typeof fetch;
    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").length;
    render(<GuestsClient initialGuests={guests} initialStats={stats} eventType="birthday" pendingAnswers={2} />);
    fireEvent.click(screen.getByRole("button", { name: "Да се провери (2)" }));
    const add = await screen.findAllByRole("button", { name: "Нов гостин" });
    fireEvent.click(add[0]);
    expect(confirm).not.toHaveBeenCalled();
    expect(await screen.findAllByRole("option", { name: "Никола" })).toHaveLength(2);
    expect(posts()).toBe(1);

    fireEvent.click(add[1]);
    expect(confirm).toHaveBeenCalledWith("„Никола“ веќе е на листата. Сепак да додадете нов гостин?");
    expect(posts()).toBe(1);
    confirm.mockRestore();
  });

  it("shows the pending count and opens the inbox; flags a guest over the invited number", async () => {
    respond({ answers: [makeAnswer()], pending: 1 });
    const over = makeGuest({ rsvp_status: "confirmed", party_size: 5, invited_party_size: 3, household_names: ["Марко", "Ива"] });
    render(<GuestsClient initialGuests={[over]} initialStats={stats} eventType="birthday" pendingAnswers={1} />);
    expect(screen.getByText("+2 над поканетите")).toBeInTheDocument();
    expect(screen.getByText("Доаѓа со").nextElementSibling).toHaveTextContent("Марко, Ива");
    fireEvent.click(screen.getByRole("button", { name: "Да се провери (1)" }));
    expect(await screen.findByRole("heading", { name: "Да се провери (1)" })).toBeInTheDocument();
  });
});

describe("CoupleAnswerForm (decision 7)", () => {
  const menus = [
    { id: "m", name: "Месо" },
    { id: "p", name: "Посно" },
  ];

  it("records a yes with the same checks as the guest form", async () => {
    const saved = makeGuest({ rsvp_status: "confirmed", party_size: 3 });
    const fetchMock = respond(saved);
    const onSaved = vi.fn();
    render(<CoupleAnswerForm guest={makeGuest()} menus={menus} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Потврден" }));
    const form = screen.getByRole("form", { name: "Внеси одговор" });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Број на лица" }), { target: { value: "3" } });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "од кои деца" }), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    expect(await screen.findByText("Децата не можат да бидат повеќе од бројот на лица.")).toBeInTheDocument();

    fireEvent.change(within(form).getByRole("spinbutton", { name: "од кои деца" }), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Мени Месо"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    expect(await screen.findByText("Изберете мени за сите 3 лица.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Мени Посно"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Со кого доаѓа"), { target: { value: "Марко, Ива" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/couple/guests/g1/answers");
    expect(JSON.parse(init.body)).toEqual({
      status: "confirmed", party_size: 3, children_count: 1, menu_counts: { m: 1, p: 2 }, no_meal_count: 0, allergies: null, comment: null, household_names: ["Марко", "Ива"],
    });
  });

  it("0181: a child without a meal counts toward the split, never more than the children", async () => {
    const fetchMock = respond(makeGuest({ rsvp_status: "confirmed", party_size: 3 }));
    render(<CoupleAnswerForm guest={makeGuest()} menus={menus} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Потврден" }));
    const form = screen.getByRole("form", { name: "Внеси одговор" });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Број на лица" }), { target: { value: "3" } });
    expect(within(form).queryByRole("spinbutton", { name: "Деца без оброк" })).not.toBeInTheDocument();
    fireEvent.change(within(form).getByRole("spinbutton", { name: "од кои деца" }), { target: { value: "1" } });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Деца без оброк" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    expect(await screen.findByText("Децата без оброк не можат да бидат повеќе од децата.")).toBeInTheDocument();

    fireEvent.change(within(form).getByRole("spinbutton", { name: "Деца без оброк" }), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Мени Месо"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ party_size: 3, children_count: 1, menu_counts: { m: 2 }, no_meal_count: 1 });
  });

  it("starts from what is recorded when it opens, not from when the window opened", () => {
    const loaded = makeGuest({ rsvp_status: "confirmed", party_size: 3, menu_counts: { m: 3 } });
    const { rerender } = render(<CoupleAnswerForm guest={loaded} menus={menus} onSaved={vi.fn()} />);
    // "Зачувај мени" in the same window, before the form is opened.
    rerender(<CoupleAnswerForm guest={{ ...loaded, menu_counts: { m: 1, p: 2 }, allergies: "Ореви" }} menus={menus} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Потврден" }));
    expect(screen.getByLabelText("Мени Месо")).toHaveValue(1);
    expect(screen.getByLabelText("Мени Посно")).toHaveValue(2);
    expect(screen.getByLabelText("Алергии")).toHaveValue("Ореви");
  });

  it("0181: shrinking the party asks to fix the children and menus in the same form", () => {
    const guest = makeGuest({ rsvp_status: "confirmed", party_size: 4, children_count: 1, menu_counts: { m: 2, p: 2 } });
    render(<CoupleAnswerForm guest={guest} menus={menus} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Потврден" }));
    const form = screen.getByRole("form", { name: "Внеси одговор" });
    expect(screen.queryByText(/Бројот на лица се промени/)).not.toBeInTheDocument();
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Број на лица" }), { target: { value: "2" } });
    expect(screen.getByText("Бројот на лица се промени - поправете ги децата и менијата погоре.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Мени Месо"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Мени Посно"), { target: { value: "1" } });
    expect(screen.queryByText(/Бројот на лица се промени/)).not.toBeInTheDocument();
  });

  it("a no sends only the status and comment", async () => {
    const fetchMock = respond(makeGuest({ rsvp_status: "declined" }));
    render(<CoupleAnswerForm guest={makeGuest()} menus={[]} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Одбиен" }));
    fireEvent.change(screen.getByLabelText("Коментар"), { target: { value: "Јави по телефон" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status: "declined", comment: "Јави по телефон" });
  });
});

describe("AnswerHistory (decision 8)", () => {
  it("loads on demand and shows before → after per answer", async () => {
    respond({
      history: [
        {
          id: "h1", createdAt: "2027-05-02T09:30:00Z", source: "couple", comment: null,
          before: { status: "confirmed", party_size: 2, children_count: 0, menu_counts: {}, allergies: null, household_names: [] },
          after: { status: "declined", party_size: 2, children_count: 0, menu_counts: {}, allergies: null, household_names: [] },
        },
      ],
    });
    render(<AnswerHistory guestId="g1" menus={[]} />);
    expect(global.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Прикажи" }));
    expect(await screen.findByText(/Потврден → Одбиен/)).toBeInTheDocument();
    expect(screen.getByText(/Внесено од вас/)).toBeInTheDocument();
  });
});

describe("CoupleAnswerForm: someone else changed the guest meanwhile (group D decision 3)", () => {
  it("sends the guest's version, shows the new answer on a 409 and keeps what was typed", async () => {
    const loaded = makeGuest({ updated_at: "2026-11-01T10:00:00.000000+00:00" });
    const theirs = makeGuest({ rsvp_status: "confirmed", party_size: 4, children_count: 1, updated_at: "2026-11-01T10:05:00.000000+00:00" });
    const saved = makeGuest({ rsvp_status: "declined", updated_at: "2026-11-01T10:06:00.000000+00:00" });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => saved });
    global.fetch = fetchMock;
    const onSaved = vi.fn();
    render(<CoupleAnswerForm guest={loaded} menus={[]} onSaved={onSaved} />);

    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Одбиен" }));
    fireEvent.change(screen.getByLabelText("Коментар"), { target: { value: "Јави по телефон" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));

    expect(await screen.findByText("Некој друг го измени ова во меѓувреме.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Сега е запишано: Потврден · 4 лица, деца: 1");
    // Still open, with the answer and the comment as typed; the guest list is not told yet.
    expect(screen.getByRole("button", { name: "Одбиен" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Коментар")).toHaveValue("Јави по телефон");
    expect(onSaved).not.toHaveBeenCalled();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ status: "declined", comment: "Јави по телефон", updated_at: loaded.updated_at });

    // Saving again goes on top of the new version.
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).updated_at).toBe(theirs.updated_at);
  });

  it("after a 409, a guest the page updated since is the version the next save sends - not the one the 409 carried", async () => {
    const loaded = makeGuest({ updated_at: "2026-11-01T10:00:00.000000+00:00" });
    const theirs = makeGuest({ rsvp_status: "confirmed", party_size: 4, updated_at: "2026-11-01T10:05:00.000000+00:00" });
    // The couple then flips the status with the quick toggle on the same page: the list hands the form a newer guest.
    const toggled = makeGuest({ rsvp_status: "later", party_size: 4, updated_at: "2026-11-01T10:07:00.000000+00:00" });
    const saved = makeGuest({ rsvp_status: "declined", updated_at: "2026-11-01T10:08:00.000000+00:00" });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => saved });
    global.fetch = fetchMock;
    const onSaved = vi.fn();
    const { rerender } = render(<CoupleAnswerForm guest={loaded} menus={[]} onSaved={onSaved} />);

    fireEvent.click(screen.getByRole("button", { name: "Внеси одговор" }));
    fireEvent.click(screen.getByRole("button", { name: "Одбиен" }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Сега е запишано: Потврден · 4 лица");

    rerender(<CoupleAnswerForm guest={toggled} menus={[]} onSaved={onSaved} />);
    // The remembered version is out of date now, so its line goes; what was typed stays.
    expect(screen.queryByText(/Сега е запишано/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Одбиен" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Зачувај одговор" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).updated_at).toBe(toggled.updated_at);
  });
});
