import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ReminderPanel } from "@/components/couple/guests/ReminderPanel";
import type { Guest } from "@/lib/couple/guests";

const share = { slug: "abcDEF123", coupleNames: "Ана и Марко", eventDate: "2027-07-20", venueName: "Сала Лотос", eventType: "wedding", emailEnabled: true };
const reminder = { sendAt: "2027-07-05T08:00:00.000Z", status: "scheduled" as const, isDefault: true, sentAt: null, sentCount: 0 };

function guest(overrides: Partial<Guest>): Guest {
  return {
    id: "g", event_id: "e1", full_name: "Гостин", phone: "070 123 456", party_size: 1, rsvp_status: "confirmed", notes: null, side: null,
    invite_token: "tokXXXXXXXXXXXXXXXXXXXXX", email: null, children_count: 0, menu_counts: {}, allergies: null, rsvp_comment: null,
    invitation_sent_at: null, invitation_channel: null, ...overrides,
  };
}

describe("ReminderPanel (A10)", () => {
  it("shows the default time in Skopje and saves a new one", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...reminder, sendAt: "2027-07-10T14:30:00.000Z", isDefault: false }) });
    render(<ReminderPanel initial={reminder} guests={[]} share={share} />);

    expect(screen.getByText(/Email до гостите/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Кога да се прати потсетникот" })).toBeInTheDocument();
    expect(screen.getByLabelText("Датум на потсетникот")).toHaveValue("2027-07-05");
    expect(screen.getByLabelText("Време на потсетникот")).toHaveValue("10:00");

    fireEvent.change(screen.getByLabelText("Датум на потсетникот"), { target: { value: "2027-07-10" } });
    fireEvent.change(screen.getByLabelText("Време на потсетникот"), { target: { value: "16:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај потсетник" }));
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/reminder",
        expect.objectContaining({ method: "PATCH", body: JSON.stringify({ send_at: "2027-07-10T14:30:00.000Z", enabled: true }) }),
      ),
    );
    expect(await screen.findByText("Потсетникот е зачуван.")).toBeInTheDocument();
  });

  it("switches the reminder off", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...reminder, status: "cancelled", isDefault: false }) });
    render(<ReminderPanel initial={reminder} guests={[]} share={share} />);
    fireEvent.click(screen.getByLabelText("Прати потсетник по email"));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај потсетник" }));
    await waitFor(() => expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body).enabled).toBe(false));
  });

  it("says the reminder moved with the event date, until the couple saves it (group D 5a)", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ...reminder, sendAt: "2027-07-12T14:30:00.000Z", isDefault: false, dateChange: null }) });
    render(
      <ReminderPanel initial={{ ...reminder, sendAt: "2027-07-12T14:30:00.000Z", isDefault: false, dateChange: "moved" }} guests={[]} share={share} />,
    );
    const note = "Датумот на настанот е променет — потсетникот е поместен на 12.07.2027 16:30.";
    expect(screen.getByRole("status")).toHaveTextContent(note);
    expect(screen.getByLabelText("Датум на потсетникот")).toHaveValue("2027-07-12");

    fireEvent.click(screen.getByRole("button", { name: "Зачувај потсетник" }));
    expect(await screen.findByText("Потсетникот е зачуван.")).toBeInTheDocument();
    expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it("says the reminder is back on the default time when the moved time had passed", () => {
    render(<ReminderPanel initial={{ ...reminder, dateChange: "reset" }} guests={[]} share={share} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Датумот на настанот е променет — потсетникот е вратен на стандардното време: 05.07.2027 10:00.",
    );
  });

  it("says the reminder was not sent by itself when the new date is too close, and offers everyone for a manual reminder", () => {
    const withEmail = guest({ id: "g1", full_name: "Ана Со Мејл", email: "ana@example.com" });
    render(
      <ReminderPanel initial={{ ...reminder, status: "cancelled", isDefault: false, dateChange: "too_close" }} guests={[withEmail]} share={share} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Потсетникот не е испратен автоматски — датумот е преблиску. Испратете го рачно ако сакате.");
    expect(screen.queryByText(/Датумот на настанот е променет/)).not.toBeInTheDocument();
    // Switched off: the box is unticked, and the couple can still tick it and pick a new time.
    expect(screen.getByLabelText("Прати потсетник по email")).not.toBeChecked();
    // A guest with an email would normally get the email; now they are in the manual list too.
    expect(within(screen.getByRole("list", { name: "Прати рачно" })).getByText("Ана Со Мејл")).toBeInTheDocument();
  });

  it("says the date changed after sending, and shows the form to pick a new time", () => {
    render(<ReminderPanel initial={{ ...reminder, status: "cancelled", dateChange: "moved_after_sent" }} guests={[]} share={share} />);
    expect(screen.getByText("Датумот на настанот е променет по праќањето. Изберете време за нов потсетник или оставете го исклучен.")).toBeInTheDocument();
    expect(screen.getByLabelText("Датум на потсетникот")).toBeInTheDocument();
  });

  it("after Прати сега (scheduled, time in the past) shows the pending message instead of the form", () => {
    render(<ReminderPanel initial={{ ...reminder, sendAt: "2020-01-01T08:00:00.000Z" }} guests={[]} share={share} />);
    expect(screen.getByText("Потсетникот ќе се прати при следното праќање — најдоцна до утре.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Датум на потсетникот")).toBeNull();
  });

  it("shows no date-change note normally, nor once the reminder was sent", () => {
    const { unmount } = render(<ReminderPanel initial={reminder} guests={[]} share={share} />);
    expect(screen.queryByText(/Датумот на настанот е променет/)).not.toBeInTheDocument();
    unmount();
    render(<ReminderPanel initial={{ ...reminder, status: "sent", sentAt: "2027-07-05T08:07:00.000Z", sentCount: 3, dateChange: "moved" }} guests={[]} share={share} />);
    expect(screen.queryByText(/Датумот на настанот е променет/)).not.toBeInTheDocument();
  });

  it("reports a sent reminder and no longer offers to change it", () => {
    render(<ReminderPanel initial={{ ...reminder, status: "sent", sentAt: "2027-07-05T08:07:00.000Z", sentCount: 12 }} guests={[]} share={share} />);
    expect(screen.getByText(/Испратен .* до 12 гости/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Зачувај потсетник" })).not.toBeInTheDocument();
  });

  it("lists yes/later guests without email for sending by hand, with the reminder text", () => {
    const guests = [
      guest({ id: "a", full_name: "Без Email", rsvp_status: "confirmed" }),
      guest({ id: "b", full_name: "Подоцна", rsvp_status: "later" }),
      guest({ id: "c", full_name: "Со Email", email: "x@example.mk" }),
      guest({ id: "d", full_name: "Одбил", rsvp_status: "declined" }),
    ];
    render(<ReminderPanel initial={reminder} guests={guests} share={share} />);
    const manual = screen.getByRole("list", { name: "Прати рачно" });
    expect(within(manual).getAllByRole("listitem").map((li) => li.querySelector("strong")!.textContent)).toEqual(["Без Email", "Подоцна"]);
    const wa = within(manual).getAllByRole("link", { name: "WhatsApp" })[0].getAttribute("href")!;
    expect(decodeURIComponent(wa)).toContain("Ве потсетуваме на свадбата на Ана и Марко");
  });

  it("lists everyone to remind by hand when email is off, ", () => {
    const guests = [
      guest({ id: "a", full_name: "Со Email Невеста", email: "x@example.mk", side: "bride" }),
      guest({ id: "b", full_name: "Младоженецов", side: "groom" }),
    ];
    render(<ReminderPanel initial={reminder} guests={guests} share={{ ...share, emailEnabled: false }} />);
    expect(screen.getByText(/Email не е вклучен/)).toBeInTheDocument();
    const names = within(screen.getByRole("list", { name: "Прати рачно" })).getAllByRole("listitem").map((li) => li.querySelector("strong")!.textContent);
    expect(names).toEqual(["Со Email Невеста", "Младоженецов"]);
  });

  it("lists guests the email did not reach, with the reason and WhatsApp/Viber, for every side", () => {
    const failedGuest = (o: Partial<Guest>) => guest({ ...o, reminder_failed_at: "2027-07-05T08:00:00.000Z" } as Partial<Guest>);
    const guests = [
      failedGuest({ id: "a", full_name: "Грешен Мејл", email: "gresen@example.mk", side: "groom" }),
      failedGuest({ id: "b", full_name: "Туѓа Страна", email: "tugja@example.mk", side: "bride" }),
      guest({ id: "c", full_name: "Добар Мејл", email: "dobar@example.mk", side: "groom" }),
    ];
    render(<ReminderPanel initial={{ ...reminder, status: "sent", sentAt: "2027-07-05T08:07:00.000Z", sentCount: 1 }} guests={guests} share={share} />);
    const list = screen.getByRole("list", { name: "Не пристигна до" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    const item = within(list).getAllByRole("listitem")[0];
    expect(item).toHaveTextContent("Грешен Мејл");
    expect(item).toHaveTextContent("Email: gresen@example.mk");
    expect(decodeURIComponent(within(item).getByRole("link", { name: "WhatsApp" }).getAttribute("href")!)).toContain("Ве потсетуваме на свадбата на Ана и Марко");
    expect(within(item).getByRole("link", { name: "Viber" })).toBeInTheDocument();
    expect(screen.getByText("Ќе се обидеме повторно при следното праќање. Ако адресата не е точна, поправете ја во листата на гости или пратете рачно.")).toBeInTheDocument();
  });

  it("shows no 'did not arrive' list when no guest failed", () => {
    render(<ReminderPanel initial={reminder} guests={[guest({ id: "a", email: "a@example.mk" })]} share={share} />);
    expect(screen.queryByRole("list", { name: "Не пристигна до" })).toBeNull();
    expect(screen.queryByText("Не пристигна до")).toBeNull();
  });
});
