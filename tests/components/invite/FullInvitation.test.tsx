import { describe, it, expect } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { vi } from "vitest";

// next/font is compiled by Next, not available under jsdom.
vi.mock("next/font/google", () => {
  const font = () => ({ className: "font", style: { fontFamily: "serif" } });
  return {
    Great_Vibes: font, Cormorant_Garamond: font, Marck_Script: font, Playfair_Display: font,
    EB_Garamond: font, Manrope: font, Amatic_SC: font, Caveat: font,
  };
});
import { FullInvitation } from "@/components/invite/FullInvitation";
import { SEAT_LOOKUP_ANCHOR } from "@/lib/seating/qr";

const invitation = {
  couple_names: "Ана и Марко",
  event_date: "2027-06-12",
  start_time: "18:00:00",
  venue_name: "Сала Лотос",
  room_names: [],
  template_id: "elegant-gold",
  message: null,
  photo_path: null,
  event_type: "wedding",
  agenda: [],
  locations: [],
  menus: [],
};

const withProgramme = {
  ...invitation,
  agenda: [
    { time: "16:00", title: "Собирање на гостите", location: null, address: null, map_url: null },
    { time: "18:00", title: "Венчавка", location: "Црква Св. Никола", address: "Радовиш", map_url: "https://maps.app.goo.gl/abc" },
  ],
  locations: [
    { label: "Црква Св. Никола", address: "Радовиш", map_url: "https://maps.app.goo.gl/abc" },
    { label: "Матично", address: null, map_url: "javascript:alert(1)" },
  ],
  menus: [
    {
      id: "m1",
      name: "Месно мени",
      dishes: [
        { course: "starter" as const, name: "Мезе" },
        { course: "main" as const, name: "Печено пиле" },
        { course: "main" as const, name: "Сарма" },
      ],
    },
    { id: "m2", name: "Посно мени", dishes: [{ course: "main" as const, name: "Грав" }] },
  ],
};

const invitee = {
  fullName: "Петар Петровски",
  rsvpStatus: "invited",
  partySize: 2,
  childrenCount: 0,
  menuCounts: {},
  allergies: null,
  rsvpComment: null,
};

describe("FullInvitation", () => {
  it("addresses the guest by name on a personal link (A1)", () => {
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} invitee={invitee} guestToken={"T".repeat(24)} />);
    expect(screen.getByRole("heading", { name: /Петар Петровски/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("Име и презиме")).not.toBeInTheDocument();
  });

  it("stays the generic invitation without a guest", () => {
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
    expect(screen.queryByText(/Петар Петровски/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Име и презиме")).toBeInTheDocument();
  });

  it("shows the day's programme in order, with times (A14)", () => {
    render(<FullInvitation slug="abc123" invitation={withProgramme} photoUrl={null} />);
    const programme = screen.getByRole("list", { name: "Програма" });
    expect(within(programme).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["16:00Собирање на гостите", "18:00ВенчавкаЦрква Св. Никола, Радовиш · Мапа"]);
    // 0156: an item's place sits under its title, with a map link.
    expect(within(programme).getByRole("link", { name: "Мапа" })).toHaveAttribute("href", "https://maps.app.goo.gl/abc");
  });

  it("shows each place once, in the programme, with a safe map link (A14, A1)", () => {
    render(<FullInvitation slug="abc123" invitation={withProgramme} photoUrl={null} />);
    // No second "Локации" list repeating the programme's places.
    expect(screen.queryByRole("region", { name: "Локации" })).not.toBeInTheDocument();
    expect(screen.getAllByText(/Црква Св. Никола/)).toHaveLength(1);
    const map = screen.getByRole("link", { name: "Мапа" });
    expect(map).toHaveAttribute("href", "https://maps.app.goo.gl/abc");
    expect(map).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it("shows a small lazy photo for an item that has one, pointing at the invitation's photo route (D2)", () => {
    const withPhoto = { ...withProgramme, agenda: [{ ...withProgramme.agenda[0], id: "item-1", photo: true }, { ...withProgramme.agenda[1], id: "item-2", photo: false }] };
    const { rerender } = render(<FullInvitation slug="abc123" invitation={withPhoto} photoUrl={null} />);
    const img = screen.getByRole("img", { name: withProgramme.agenda[0].title });
    expect(img).toHaveAttribute("src", "/api/invite/abc123/agenda/item-1/photo");
    expect(img).toHaveAttribute("loading", "lazy");
    expect(screen.queryByRole("img", { name: withProgramme.agenda[1].title })).not.toBeInTheDocument();
    rerender(<FullInvitation slug="abc123" invitation={withPhoto} photoUrl={null} invitee={invitee} guestToken={"T".repeat(24)} />);
    expect(screen.getByRole("img", { name: withProgramme.agenda[0].title })).toHaveAttribute("src", `/api/invite/abc123/agenda/item-1/photo?g=${"T".repeat(24)}`);
  });

  it("lists each menu with its dishes by course (A14)", () => {
    render(<FullInvitation slug="abc123" invitation={withProgramme} photoUrl={null} />);
    const menu = screen.getByRole("region", { name: "Мени" });
    expect(within(menu).getByRole("heading", { name: "Месно мени" })).toBeInTheDocument();
    expect(within(menu).getByRole("heading", { name: "Посно мени" })).toBeInTheDocument();
    expect(within(menu).getAllByRole("heading", { name: "Главно јадење" })).toHaveLength(2);
    expect(within(menu).getByText("Сарма")).toBeInTheDocument();
    expect(within(menu).getByText("Грав")).toBeInTheDocument();
  });

  it("leaves out empty sections", () => {
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
    expect(screen.queryByRole("list", { name: "Програма" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Мени" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Локации" })).not.toBeInTheDocument();
  });

  it("speaks Macedonian in every template", () => {
    for (const template_id of ["romantic-floral", "elegant-gold", "classic-minimal", "modern-watercolor", "rustic", "royal-green"]) {
      const { unmount } = render(<FullInvitation slug="abc123" invitation={{ ...invitation, template_id }} photoUrl={null} />);
      expect(document.body.textContent, template_id).not.toMatch(/You're invited|RSVP/);
      unmount();
    }
  });

  it("gives a personal page its sections and the guest's table (A15)", () => {
    render(
      <FullInvitation
        slug="abc123"
        invitation={withProgramme}
        photoUrl={null}
        invitee={invitee}
        guestToken={"T".repeat(24)}
        mySeat={{ found: true, seat: { table_label: "Маса 5", seat_number: 3, room_name: "Сала Лотос" } }}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Делови од поканата" });
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual(["Покана", "Мојата маса", "Програма", "Потврда"]);
    const table = screen.getByRole("region", { name: "Мојата маса" });
    expect(table).toHaveTextContent("МАСА 5 – СЕДИШТЕ 3");
    expect(table).toHaveTextContent("Сала Лотос");
    expect(screen.queryByRole("region", { name: "Каде седам?" })).not.toBeInTheDocument();
  });

  it("tells a personal-link guest when seating is not ready yet", () => {
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} invitee={invitee} guestToken={"T".repeat(24)} mySeat={{ found: true, seat: null }} />);
    expect(screen.getByRole("region", { name: "Мојата маса" })).toHaveTextContent("Распоредот на маси уште не е готов");
  });

  it("offers 'Каде седам?' on the shared link and shows only the table (A16)", async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ seat: { table_label: "Маса 12", seat_number: null, room_name: "Сала Лотос" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ seat: null }) });
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
    const finder = screen.getByRole("region", { name: "Каде седам?" });
    // Table QR cards (Session 3, lib/seating/qr.ts) open the invitation at this anchor.
    expect(finder).toHaveAttribute("id", SEAT_LOOKUP_ANCHOR);

    fireEvent.change(within(finder).getByLabelText("Вашето име (како на поканата)"), { target: { value: "Петар Петровски" } });
    fireEvent.click(within(finder).getByRole("button", { name: "Најди ја мојата маса" }));
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith("/api/invite/abc123/seat", expect.objectContaining({ method: "POST", body: JSON.stringify({ name: "Петар Петровски" }) })),
    );
    expect(await within(finder).findByText(/МАСА 12/)).toBeInTheDocument();

    fireEvent.change(within(finder).getByLabelText("Вашето име (како на поканата)"), { target: { value: "Некој" } });
    fireEvent.click(within(finder).getByRole("button", { name: "Најди ја мојата маса" }));
    expect(await within(finder).findByText(/Не најдовме маса за тоа име/)).toBeInTheDocument();
  });

  it("says tomorrow and today above the countdown, and nothing extra before (A19)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2027-05-13T10:00:00Z"));
      const { unmount } = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
      await screen.findByText("Со чест Ве покануваме");
      expect(screen.queryByText(/е денот!/)).not.toBeInTheDocument(); // the timer already counts the days
      unmount();
      vi.setSystemTime(new Date("2027-06-11T10:00:00Z"));
      const second = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
      expect(await screen.findByText("УТРЕ е денот!")).toBeInTheDocument();
      second.unmount();
      vi.setSystemTime(new Date("2027-06-12T10:00:00Z"));
      render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
      expect(await screen.findByText("ДЕНЕС е денот!")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves out the seat sections when the package has no seating", () => {
    render(<FullInvitation slug="abc123" invitation={{ ...invitation, seating_enabled: false }} photoUrl={null} />);
    expect(screen.queryByRole("region", { name: "Каде седам?" })).not.toBeInTheDocument();
    render(
      <FullInvitation
        slug="abc123"
        invitation={{ ...invitation, seating_enabled: false }}
        photoUrl={null}
        invitee={invitee}
        guestToken={"T".repeat(24)}
        mySeat={{ found: false, seat: null }}
      />,
    );
    expect(screen.queryByRole("region", { name: "Мојата маса" })).not.toBeInTheDocument();
  });

  it("0180: a declined guest is not told seating isn't ready, and it follows a change made on the page", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    render(
      <FullInvitation
        slug="abc123"
        invitation={invitation}
        photoUrl={null}
        invitee={{ ...invitee, rsvpStatus: "declined" }}
        guestToken={"T".repeat(24)}
        mySeat={{ found: true, seat: null }}
      />,
    );
    const region = screen.getByRole("region", { name: "Мојата маса" });
    expect(region).toHaveTextContent("Одговоривте дека нема да присуствувате.");
    expect(region).not.toHaveTextContent("Распоредот на маси уште не е готов");

    fireEvent.click(screen.getByRole("button", { name: "Промени го одговорот" }));
    fireEvent.click(screen.getByRole("button", { name: "Ќе присуствувам" }));
    fireEvent.click(screen.getByRole("button", { name: "Испрати одговор" }));
    await waitFor(() => expect(screen.getByRole("region", { name: "Мојата маса" })).toHaveTextContent("Распоредот на маси уште не е готов"));
  });

  it("0180: a cancelled event shows the notice, no form and no seat lookup", () => {
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} rsvp={{ phase: "cancelled", deadline: "2027-05-28", postponedTo: null, reconfirm: false }} />);
    expect(screen.getByText("Настанот е откажан.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Име и презиме")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Каде седам?" })).not.toBeInTheDocument();
  });

  it("T1.4: a cancelled event says so first and shows no countdown, programme, menu, message or album", () => {
    const { container } = render(
      <FullInvitation
        slug="abc123"
        invitation={{ ...withProgramme, message: "Дојдете со нас" }}
        photoUrl={null}
        invitee={{ ...invitee, rsvpStatus: "confirmed" }}
        guestToken={"t".repeat(24)}
        albumPath="/e/abc"
        rsvp={{ phase: "cancelled", deadline: "2027-05-28", postponedTo: null, reconfirm: false }}
      />,
    );
    const text = container.textContent!;
    expect(text.indexOf("Настанот е откажан.")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Настанот е откажан.")).toBeLessThan(text.indexOf("Ана и Марко"));
    expect(screen.getAllByText("Настанот е откажан.")).toHaveLength(1);
    for (const gone of ["Програма", "Венчавка", "Печено пиле", "Дојдете со нас", "покануваме", "дена", "Фото"]) expect(text).not.toContain(gone);
  });

  it("T1.4: 'Одговори за друго лице' takes the first person's album QR away with their answer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true, remember: "r1" }) }));
    const { container } = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} albumPath="/e/abc" />);
    fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Ана Петрова" } });
    fireEvent.click(screen.getByRole("button", { name: "Ќе присуствувам" }));
    expect(container.querySelector("#fotografii")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Испрати одговор" }));
    await screen.findByRole("button", { name: "Одговори за друго лице" });
    expect(container.querySelector("#fotografii")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Одговори за друго лице" }));
    expect(container.querySelector("#fotografii")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("0180: the deadline is shown above the form", () => {
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} rsvp={{ phase: "open", deadline: "2027-05-28", postponedTo: null, reconfirm: false }} />);
    expect(screen.getByText("Ве молиме одговорете до 28.05.2027")).toBeInTheDocument();
  });

  it("asks about allergies on every invitation, a wedding's too", () => {
    const { unmount } = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Ќе присуствувам" }));
    expect(screen.getByLabelText(/Алергии/)).toBeInTheDocument();
    unmount();
    render(<FullInvitation slug="abc123" invitation={{ ...invitation, event_type: "birthday" }} photoUrl={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Ќе присуствувам" }));
    expect(screen.getByLabelText(/Алергии/)).toBeInTheDocument();
  });

  it("shows the photo-album QR only to a guest who is coming, and only when the album exists (A5)", () => {
    const confirmed = { ...invitee, rsvpStatus: "confirmed" as const };
    const { unmount } = render(
      <FullInvitation slug="abc123" invitation={invitation} photoUrl={null} invitee={confirmed} guestToken={"T".repeat(24)} albumPath="/e/tok" />,
    );
    expect(screen.getByText(/Скенирајте го QR-кодот и споделете ги вашите фотографии/)).toBeInTheDocument();
    unmount();
    render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} invitee={confirmed} guestToken={"T".repeat(24)} albumPath={null} />);
    expect(screen.queryByText(/Скенирајте го QR-кодот/)).not.toBeInTheDocument();
  });
  describe("the couple's font and colours (0222)", () => {
    const main = () => document.querySelector("main") as HTMLElement;

    it("leaves the template as it was when nothing is chosen", () => {
      render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
      expect(main()).toHaveAttribute("data-invitation-font", "template");
      expect(main()).toHaveAttribute("data-invitation-palette", "template");
      expect(main().style.color).toBe("rgb(58, 46, 31)"); // elegant-gold's own text
      expect(main().tagName).toBe("MAIN");
      expect(main()).not.toHaveAttribute("inert");
    });

    it("puts the chosen palette on the page, the RSVP card, the seat finder and the programme", () => {
      render(<FullInvitation slug="abc123" invitation={{ ...withProgramme, palette_id: "forest", font_id: "classic" }} photoUrl={null} />);
      expect(main()).toHaveAttribute("data-invitation-palette", "forest");
      expect(main()).toHaveAttribute("data-invitation-font", "classic");
      expect(main().style.color).toBe("rgb(243, 238, 223)");
      // SeatFinder: its label and button take the palette's text colour, its input the line colour.
      const finder = screen.getByRole("region", { name: "Каде седам?" });
      expect(within(finder).getByText("Вашето име (како на поканата)")).toHaveStyle({ color: "rgb(243, 238, 223)" });
      expect(within(finder).getByLabelText("Вашето име (како на поканата)")).toHaveStyle({ borderColor: "#C9BC94" });
      // RsvpForm: the chosen answer takes the palette's accent.
      fireEvent.click(screen.getByRole("button", { name: "Ќе присуствувам" }));
      expect(screen.getByRole("button", { name: "Ќе присуствувам" })).toHaveStyle({ background: "#4F5D3A" });
    });

    it("an id that no longer exists renders the template's own", () => {
      render(<FullInvitation slug="abc123" invitation={{ ...invitation, palette_id: "gone", font_id: "gone" }} photoUrl={null} />);
      expect(main()).toHaveAttribute("data-invitation-font", "template");
      expect(main()).toHaveAttribute("data-invitation-palette", "template");
    });

    it("the closing stripe of the royal template follows the palette's card colour", () => {
      const { container } = render(<FullInvitation slug="abc123" invitation={{ ...invitation, template_id: "royal-green", palette_id: "burgundy" }} photoUrl={null} />);
      const stripe = [...container.querySelectorAll("main > div")].find((d) => (d as HTMLElement).style.height === "28px") as HTMLElement;
      expect(stripe.style.background).toBe("rgb(251, 241, 239)");
    });
  });

  describe("T2.4", () => {
    const personal = { invitee, guestToken: "T".repeat(24) };

    it("clips instead of hiding, so the sticky menu can stick, and fills the phone's real height", () => {
      render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} {...personal} />);
      const main = screen.getByRole("main");
      expect(main.style.overflow).toBe("clip");
      expect(main.style.minHeight).toBe("100dvh");
      expect(screen.getByRole("navigation", { name: "Делови од поканата" }).style.position).toBe("sticky");
    });

    it("greets a personal guest once", () => {
      const { container } = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} {...personal} />);
      expect(container.textContent!.match(/покануваме/g)).toHaveLength(1);
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    });

    it("mirrors the right corner ornament and draws one rule in the minimal design", () => {
      const { container, unmount } = render(<FullInvitation slug="abc123" invitation={{ ...invitation, template_id: "elegant-gold" }} photoUrl={null} />);
      const corners = container.querySelectorAll<SVGElement>('svg[width="56"]');
      expect([...corners].map((c) => c.style.transform)).toEqual(["", "scaleX(-1)"]);
      unmount();
      const minimal = render(<FullInvitation slug="abc123" invitation={{ ...invitation, template_id: "classic-minimal" }} photoUrl={null} />);
      const rules = [...minimal.container.querySelectorAll<HTMLElement>("div")].filter((d) => d.style.width === "64px" && d.style.height === "1px");
      expect(rules).toHaveLength(2); // one above the names, one below
    });

    it("offers a fixed way to the form on the shared link, until the guest has answered", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) }));
      render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
      expect(screen.getByRole("link", { name: "Потврди доаѓање" })).toHaveAttribute("href", "#potvrda");
      fireEvent.change(screen.getByLabelText("Име и презиме"), { target: { value: "Ана Петрова" } });
      fireEvent.click(screen.getByRole("button", { name: "Ќе присуствувам" }));
      fireEvent.click(screen.getByRole("button", { name: "Испрати одговор" }));
      await waitFor(() => expect(screen.queryByRole("link", { name: "Потврди доаѓање" })).toBeNull());
      vi.unstubAllGlobals();
    });

    it("shows no fixed button on a personal link, after the deadline, when cancelled or in the preview", () => {
      for (const props of [
        personal,
        { rsvp: { phase: "closed" as const, deadline: "2027-05-28", postponedTo: null, reconfirm: false } },
        { rsvp: { phase: "cancelled" as const, deadline: "2027-05-28", postponedTo: null, reconfirm: false } },
        { preview: true },
      ]) {
        const { container, unmount } = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} {...props} />);
        expect(container.textContent).not.toContain("Потврди доаѓање");
        unmount();
      }
    });

    it("keeps the privacy link inside the page, in the design's own colour", () => {
      render(<FullInvitation slug="abc123" invitation={{ ...invitation, template_id: "royal-green" }} photoUrl={null} />);
      const link = within(screen.getByRole("main")).getByRole("link", { name: "Политика за приватност" });
      expect(link).toHaveAttribute("href", "/privacy");
      expect(link).toHaveStyle({ color: "#E4DDC8" });
    });

    it("counts down to the hall's hour in Skopje, whatever the guest's own time zone, and starts one interval", () => {
      vi.useFakeTimers();
      const start = vi.spyOn(globalThis, "setInterval");
      try {
        // 18:00 in Skopje on 12.06.2027 is 16:00 UTC.
        vi.setSystemTime(new Date("2027-06-12T14:30:00Z"));
        const { container, rerender } = render(<FullInvitation slug="abc123" invitation={invitation} photoUrl={null} />);
        expect(container.textContent).toContain("00дена:01часа:30минути:00секунди");
        const before = start.mock.calls.length;
        rerender(<FullInvitation slug="abc123" invitation={{ ...invitation }} photoUrl={null} />);
        expect(start.mock.calls.length).toBe(before);
      } finally {
        start.mockRestore();
        vi.useRealTimers();
      }
    });
  });
});
