// tests/components/couple/InvitationClient.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { InvitationClient } from "@/components/couple/InvitationClient";

// next/font is compiled by Next, not available under jsdom (the live preview draws FullInvitation).
vi.mock("next/font/google", () => {
  const font = () => ({ className: "font", style: { fontFamily: "serif" } });
  return {
    Great_Vibes: font, Cormorant_Garamond: font, Marck_Script: font, Playfair_Display: font,
    EB_Garamond: font, Manrope: font, Amatic_SC: font, Caveat: font,
  };
});

// SEC-005: the photo goes straight to Storage with a signed upload.
const uploadToSignedUrl = vi.hoisted(() => vi.fn(async () => ({ data: { path: "p" }, error: null })));
vi.mock("@/lib/supabase/client", () => ({
  createBrowserSupabaseClient: () => ({ storage: { from: () => ({ uploadToSignedUrl }) } }),
}));

/** fetch for the two-step photo flow (+ the invitation row endpoint). */
function photoFetch(extra: (url: string) => unknown = () => undefined) {
  return vi.fn().mockImplementation((url: string) => {
    const custom = extra(url);
    if (custom) return Promise.resolve(custom);
    if (url === "/api/couple/invitation/photo") {
      return Promise.resolve({ ok: true, json: async () => ({ path: "uploads/e1/abc", token: "tok" }) });
    }
    if (url === "/api/couple/invitation/photo/confirm") {
      return Promise.resolve({ ok: true, json: async () => ({ photo_path: "e1-123.jpg" }) });
    }
    return Promise.reject(new Error(`Unexpected fetch call: ${url}`));
  });
}

describe("InvitationClient", () => {
  it("locks the premium templates when the package lacks them", () => {
    render(<InvitationClient initialInvitation={null} coupleNames="Ана & Марко" eventDate="2027-06-15" allTemplates={false} />);
    const premium = screen.getByRole("button", { name: /Кралско писмо/ });
    expect(premium).toBeDisabled();
    expect(premium).toHaveTextContent("заклучено");
    expect(screen.getByRole("button", { name: /Класичен минималист/ })).toBeEnabled();
  });

  it("marks the premium templates (A13)", () => {
    render(<InvitationClient initialInvitation={null} coupleNames="Ана & Марко" eventDate="2027-06-15" />);
    expect(screen.getByRole("button", { name: /Модерен акварел/ })).toHaveTextContent("Премиум");
    expect(screen.getByRole("button", { name: /Елегантен златен/ })).not.toHaveTextContent("Премиум");
    expect(screen.getByRole("button", { name: /Класичен минималист/ })).not.toHaveTextContent("Премиум");
  });

  it("lets the couple pick a template, add a message, and generate a link", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        event_id: "e1",
        template_id: "elegant-gold",
        message: "Се радуваме!",
        photo_path: null,
        public_slug: "abc123",
      }),
    });
    render(<InvitationClient initialInvitation={null} coupleNames="Ана & Марко" eventDate="2027-06-15" />);

    fireEvent.click(screen.getByRole("button", { name: /елегантен златен/i }));
    fireEvent.change(screen.getByPlaceholderText(/порака/i), { target: { value: "Се радуваме!" } });
    fireEvent.click(screen.getByRole("button", { name: /генерирај линк/i }));

    await waitFor(() => expect(screen.getByText(/abc123/i)).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/couple/invitation",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ template_id: "elegant-gold", message: "Се радуваме!", font_id: null, palette_id: null }),
      })
    );
  });

  it("labels the button 'Зачувај промени' (not 'Генерирај линк') once an invitation exists, and switching templates updates the same link", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        event_id: "e1",
        template_id: "royal-green",
        message: null,
        photo_path: null,
        public_slug: "existing-slug",
      }),
    });
    render(
      <InvitationClient
        initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: null, public_slug: "existing-slug" }}
        coupleNames="Ана & Марко"
        eventDate="2027-06-15"
      />
    );

    expect(screen.queryByRole("button", { name: /^генерирај линк$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /зачувај промени/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /кралско писмо/i }));
    fireEvent.click(screen.getByRole("button", { name: /зачувај промени/i }));

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/invitation",
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ template_id: "royal-green", message: null, font_id: null, palette_id: null }),
        })
      )
    );
    // Same slug stays — switching templates updates the existing link in place.
    expect(await screen.findByText(/existing-slug/i)).toBeInTheDocument();
  });

  it("uploads a photo straight to Storage, then confirms it", async () => {
    global.fetch = photoFetch();
    render(
      <InvitationClient
        initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: null, public_slug: "existing-slug" }}
        coupleNames="Ана & Марко"
        eventDate="2027-06-15"
      />
    );

    const file = new File(["photo-bytes"], "photo.jpg", { type: "image/jpeg" });
    const input = screen.getByLabelText(/фотографија/i);
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/invitation/photo/confirm",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ path: "uploads/e1/abc" }) })
      )
    );
    expect(uploadToSignedUrl).toHaveBeenCalledWith("uploads/e1/abc", "tok", file, expect.objectContaining({ contentType: "image/jpeg" }));
    expect(await screen.findByText(/Фотографијата е прикачена/)).toBeInTheDocument();
  });

  it("shows the app's message when Storage refuses the file", async () => {
    global.fetch = photoFetch();
    uploadToSignedUrl.mockResolvedValueOnce({ data: null, error: new Error("mime type not supported") } as never);
    render(
      <InvitationClient
        initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: null, public_slug: "existing-slug" }}
        coupleNames="Ана & Марко"
        eventDate="2027-06-15"
      />
    );
    fireEvent.change(screen.getByLabelText(/фотографија/i), { target: { files: [new File(["<svg/>"], "x.svg", { type: "image/svg+xml" })] } });
    expect(await screen.findByText(/не е поддржана слика или е преголема/)).toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalledWith("/api/couple/invitation/photo/confirm", expect.anything());
  });

  it("shows the existing link immediately when an invitation already exists", () => {
    render(
      <InvitationClient
        initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: null, public_slug: "existing-slug" }}
        coupleNames="Ана & Марко"
        eventDate="2027-06-15"
      />
    );
    expect(screen.getByText(/existing-slug/i)).toBeInTheDocument();
  });

  it("copies the invitation link to the clipboard when the copy-link button is clicked", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      <InvitationClient
        initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: null, public_slug: "existing-slug" }}
        coupleNames="Ана & Марко"
        eventDate="2027-06-15"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /копирај линк/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/invite/existing-slug")));
  });

  it("creates the invitation row first when a photo is picked before any invitation exists", async () => {
    global.fetch = photoFetch((url) =>
      url === "/api/couple/invitation"
        ? {
            ok: true,
            json: async () => ({ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: null, public_slug: "new-slug" }),
          }
        : undefined,
    );

    render(<InvitationClient initialInvitation={null} coupleNames="Ана & Марко" eventDate="2027-06-15" />);

    const file = new File(["photo-bytes"], "photo.jpg", { type: "image/jpeg" });
    const input = screen.getByLabelText(/фотографија/i);
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/invitation",
        expect.objectContaining({ method: "PUT" })
      )
    );
    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/couple/invitation/photo",
        expect.objectContaining({ method: "POST" })
      )
    );
  });

  it("keeps the chosen design and message and shows the new version when someone else saved meanwhile (409)", async () => {
    const loaded = { event_id: "e1", template_id: "romantic-floral", message: "Стара порака", photo_path: null, public_slug: "existing-slug", updated_at: "2026-11-01T10:00:00.000000+00:00" };
    const theirs = { ...loaded, message: "Нивна порака", updated_at: "2026-11-01T10:05:00.000000+00:00" };
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "Некој друг го измени ова во меѓувреме.", current: theirs }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ...theirs, message: "Моја порака", updated_at: "2026-11-01T10:06:00.000000+00:00" }) });
    render(<InvitationClient initialInvitation={loaded} coupleNames="Ана & Марко" eventDate="2027-06-15" />);

    fireEvent.change(screen.getByLabelText("Порака (опционално)"), { target: { value: "Моја порака" } });
    fireEvent.click(screen.getByRole("button", { name: /зачувај промени/i }));

    expect(await screen.findByText("Некој друг го измени ова во меѓувреме.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("порака: „Нивна порака“");
    expect(screen.getByLabelText("Порака (опционално)")).toHaveValue("Моја порака");
    expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)).toEqual({
      template_id: "romantic-floral",
      message: "Моја порака",
      font_id: null,
      palette_id: null,
      updated_at: loaded.updated_at,
    });

    // Saving again goes on top of the new version.
    fireEvent.click(screen.getByRole("button", { name: /зачувај промени/i }));
    expect(await screen.findByText("Поканата е зачувана.")).toBeInTheDocument();
    expect(JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][1].body).updated_at).toBe(theirs.updated_at);
    expect(screen.queryByText("Некој друг го измени ова во меѓувреме.")).not.toBeInTheDocument();
  });
  describe("font and colours (0222)", () => {
    const base = {
      couple_names: "Ана и Марко",
      event_date: "2027-06-15",
      start_time: "18:00:00",
      event_type: "wedding",
      venue_name: "Сала Лотос",
      room_names: [],
      template_id: "romantic-floral",
      message: null,
      photo_path: null,
      agenda: [],
      locations: [],
      menus: [],
      seating_enabled: true,
    };
    const preview = () => document.querySelector("[data-preview]") as HTMLElement;

    it("draws the real invitation page as an inert preview, with the template's own font and colours at first", () => {
      render(<InvitationClient initialInvitation={null} coupleNames="Ана и Марко" eventDate="2027-06-15" previewBase={base} />);
      expect(preview()).toHaveAttribute("inert");
      expect(preview().tagName).toBe("DIV"); // not a second <main>
      expect(preview()).toHaveAttribute("data-invitation-template", "romantic-floral");
      expect(preview()).toHaveAttribute("data-invitation-font", "template");
      expect(preview()).toHaveAttribute("data-invitation-palette", "template");
      expect(within(preview()).getByText("Ана и Марко")).toBeInTheDocument();
      expect(within(preview()).getAllByText("Сала Лотос", { exact: false }).length).toBeGreaterThan(0);
      // The same sections guests see, not a simplified card.
      expect(within(preview()).getByRole("button", { name: "Ќе присуствувам", hidden: true })).toBeInTheDocument();
      expect(within(preview()).getByLabelText("Вашето име (како на поканата)")).toBeInTheDocument();
    });

    it("changes the preview as soon as a font, palette, template or message is picked", () => {
      render(<InvitationClient initialInvitation={null} coupleNames="Ана и Марко" eventDate="2027-06-15" previewBase={base} />);
      fireEvent.click(screen.getByRole("button", { name: "Елегантен курзив" }));
      fireEvent.click(screen.getByRole("button", { name: /Шумско зелена/ }));
      expect(preview()).toHaveAttribute("data-invitation-font", "serif");
      expect(preview()).toHaveAttribute("data-invitation-palette", "forest");
      expect(screen.getByRole("button", { name: "Елегантен курзив" })).toHaveAttribute("aria-pressed", "true");
      expect(preview().style.color).toBe("rgb(243, 238, 223)"); // the palette's text colour

      fireEvent.click(screen.getByRole("button", { name: /елегантен златен/i }));
      fireEvent.change(screen.getByLabelText("Порака (опционално)"), { target: { value: "Добре дојдовте" } });
      expect(preview()).toHaveAttribute("data-invitation-template", "elegant-gold");
      expect(within(preview()).getByText("Добре дојдовте")).toBeInTheDocument();

      // Back to the template's own.
      fireEvent.click(screen.getAllByRole("button", { name: "Според дизајнот" })[0]);
      expect(preview()).toHaveAttribute("data-invitation-font", "template");
    });

    it("saves the choice with the invitation, and starts from what was saved", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ event_id: "e1", template_id: "romantic-floral", message: null, font_id: "hand", palette_id: "sage", photo_path: null, public_slug: "s1" }),
      });
      const { unmount } = render(<InvitationClient initialInvitation={null} coupleNames="Ана и Марко" eventDate="2027-06-15" previewBase={base} />);
      fireEvent.click(screen.getByRole("button", { name: "Рачно пишан" }));
      fireEvent.click(screen.getByRole("button", { name: /Жалфија/ }));
      fireEvent.click(screen.getByRole("button", { name: /генерирај линк/i }));
      await waitFor(() =>
        expect(global.fetch).toHaveBeenCalledWith(
          "/api/couple/invitation",
          expect.objectContaining({ body: JSON.stringify({ template_id: "romantic-floral", message: null, font_id: "hand", palette_id: "sage" }) }),
        ),
      );
      unmount();

      render(
        <InvitationClient
          initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, font_id: "hand", palette_id: "sage", photo_path: null, public_slug: "s1" }}
          coupleNames="Ана и Марко"
          eventDate="2027-06-15"
          previewBase={base}
        />,
      );
      expect(preview()).toHaveAttribute("data-invitation-font", "hand");
      expect(preview()).toHaveAttribute("data-invitation-palette", "sage");
      expect(screen.getByRole("button", { name: /Жалфија/ })).toHaveAttribute("aria-pressed", "true");
    });

    it("shows an uploaded photo in the preview", () => {
      render(
        <InvitationClient
          initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, photo_path: "e1-1.jpg", public_slug: "s1" }}
          coupleNames="Ана и Марко"
          eventDate="2027-06-15"
          previewBase={base}
          photoUrlPrefix="http://storage.test/invitation-photos/"
        />,
      );
      expect(preview().querySelector("img")).toHaveAttribute("src", "http://storage.test/invitation-photos/e1-1.jpg");
    });

    it("keeps the font and colour pickers open when the premium templates are locked", () => {
      render(
        <InvitationClient
          initialInvitation={{ event_id: "e1", template_id: "romantic-floral", message: null, font_id: "hand", palette_id: "sage", photo_path: null, public_slug: "s1" }}
          coupleNames="Ана и Марко"
          eventDate="2027-06-15"
          previewBase={base}
          allTemplates={false}
        />,
      );
      for (const name of [/^Фонт/, /^Бои/]) {
        const group = screen.getByRole("group", { name });
        for (const button of within(group).getAllByRole("button")) expect(button).toBeEnabled();
        expect(within(group).queryByText(/заклучено/)).toBeNull();
      }
      expect(preview()).toHaveAttribute("data-invitation-font", "hand");
    });

    it("falls back to a bare preview when the invitation could not be read", () => {
      render(<InvitationClient initialInvitation={null} coupleNames="Ана и Марко" eventDate="2027-06-15" />);
      expect(within(preview()).getByText("Ана и Марко")).toBeInTheDocument();
    });
  });
});
