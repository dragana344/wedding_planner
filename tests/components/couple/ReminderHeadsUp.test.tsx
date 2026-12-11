import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ReminderHeadsUp } from "@/components/couple/ReminderHeadsUp";

// 2027-07-05 08:00Z = 10:00 in Skopje (summer).
const SEND_AT = "2027-07-05T08:00:00.000Z";
const headsUp = { kind: "heads_up" as const, sendAt: SEND_AT, emailEnabled: true };
const held = { kind: "held" as const, sendAt: SEND_AT, emailEnabled: true };
const resend = { kind: "resend" as const, sendAt: SEND_AT, emailEnabled: true };
const json = (body: unknown, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 400, json: () => Promise.resolve(body) } as Response);

// The refresh waits a moment so the success message can be read.
const refreshed = () => waitFor(() => expect(refresh).toHaveBeenCalled(), { timeout: 4000 });

afterEach(() => {
  vi.restoreAllMocks();
  refresh.mockClear();
});

describe("ReminderHeadsUp", () => {
  it("heads_up: shows when it goes out and that doing nothing sends it", () => {
    render(<ReminderHeadsUp notice={headsUp} />);
    expect(screen.getByText("Потсетникот до гостите се праќа на 05.07.2027 во 10:00")).toBeInTheDocument();
    expect(screen.getByText("Ако не направите ништо, потсетникот ќе се прати сам.")).toBeInTheDocument();
    expect(screen.queryByText(/Email сè уште не е вклучен/)).toBeNull();
  });

  it("heads_up without email says so", () => {
    render(<ReminderHeadsUp notice={{ ...headsUp, emailEnabled: false }} />);
    expect(screen.getByText(/Email сè уште не е вклучен — потсетникот ќе излезе штом се вклучи/)).toBeInTheDocument();
  });

  it("Остави како што е posts to confirm without a body, then refreshes", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={headsUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Остави како што е" }));
    await refreshed();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/couple/reminder/confirm");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(screen.getByRole("status")).toHaveTextContent("Во ред, потсетникот се праќа како планирано.");
  });

  it("Исклучи праќање patches enabled:false with the current time", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={headsUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Исклучи праќање" }));
    await refreshed();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/couple/reminder");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ send_at: SEND_AT, enabled: false });
    expect(screen.getByRole("status")).toHaveTextContent("Праќањето е исклучено.");
  });

  it("Помести opens the date and time fields and saves the new time enabled", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={headsUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Помести" }));
    expect(screen.getByLabelText("Датум на потсетникот")).toHaveValue("2027-07-05");
    expect(screen.getByLabelText("Време на потсетникот")).toHaveValue("10:00");
    fireEvent.change(screen.getByLabelText("Датум на потсетникот"), { target: { value: "2027-07-10" } });
    fireEvent.change(screen.getByLabelText("Време на потсетникот"), { target: { value: "16:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await refreshed();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ send_at: "2027-07-10T14:30:00.000Z", enabled: true });
    expect(screen.getByRole("status")).toHaveTextContent("Потсетникот е поместен на 10.07.2027 во 16:30.");
  });

  it("held: offers Избери време and Остави исклучен, no confirm or disable-now", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={held} />);
    expect(screen.getByText("Потсетникот е на чекање — датумот на настанот е преблиску")).toBeInTheDocument();
    expect(screen.getByText("Не се праќа сам. Изберете ново време или оставете го исклучен.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Остави како што е" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Исклучи праќање" })).toBeNull();
    expect(screen.getByRole("button", { name: "Избери време" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Остави исклучен" }));
    await refreshed();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/couple/reminder");
    expect(JSON.parse(init.body as string)).toEqual({ send_at: SEND_AT, enabled: false });
  });

  it("held: Избери време saves enabled:true", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={held} />);
    fireEvent.click(screen.getByRole("button", { name: "Избери време" }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await refreshed();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ send_at: SEND_AT, enabled: true });
  });

  it("held: Прати сега posts send-now without a body, says when, then refreshes", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={held} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати сега" }));
    await refreshed();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/couple/reminder/send-now");
    expect(init.method).toBe("POST");
    expect(init.body).toBeUndefined();
    expect(screen.getByRole("status")).toHaveTextContent("Потсетникот ќе се прати при следното праќање — најдоцна до утре.");
  });

  it("held: a failing Прати сега shows the error and does not refresh", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ error: "Потсетникот е веќе испратен." }, false)));
    render(<ReminderHeadsUp notice={held} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати сега" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Потсетникот е веќе испратен.");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("resend: says the date changed after sending and offers the three choices", () => {
    render(<ReminderHeadsUp notice={resend} />);
    expect(screen.getByText("Датумот е променет откако потсетникот беше испратен")).toBeInTheDocument();
    expect(screen.getByText("Гостите го имаат стариот датум. Да им се прати нов потсетник?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Прати нов потсетник" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Избери време" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Не праќај" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Остави како што е" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Прати сега" })).toBeNull();
  });

  it("resend: Прати нов потсетник posts send-now", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={resend} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати нов потсетник" }));
    await refreshed();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/couple/reminder/send-now");
    expect(init.method).toBe("POST");
    expect(screen.getByRole("status")).toHaveTextContent("Потсетникот ќе се прати при следното праќање — најдоцна до утре.");
  });

  it("resend: Не праќај patches enabled:false with the current time", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={resend} />);
    fireEvent.click(screen.getByRole("button", { name: "Не праќај" }));
    await refreshed();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/couple/reminder");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ send_at: SEND_AT, enabled: false });
    expect(screen.getByRole("status")).toHaveTextContent("Нов потсетник нема да се праќа.");
  });

  it("resend: Избери време saves enabled:true; a failing Прати нов потсетник shows the error", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(<ReminderHeadsUp notice={resend} />);
    fireEvent.click(screen.getByRole("button", { name: "Избери време" }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај" }));
    await refreshed();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ send_at: SEND_AT, enabled: true });
    unmount();

    vi.stubGlobal("fetch", vi.fn(() => json({ error: "Не успеа." }, false)));
    render(<ReminderHeadsUp notice={resend} />);
    fireEvent.click(screen.getByRole("button", { name: "Прати нов потсетник" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не успеа.");
  });

  it("resend/details: says the reminder's details changed, with the same three choices", async () => {
    const fetchMock = vi.fn(() => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReminderHeadsUp notice={{ ...resend, reason: "details" }} />);
    expect(screen.getByText("Податоците во потсетникот се променети откако беше испратен")).toBeInTheDocument();
    expect(screen.getByText("Да им се прати нов потсетник со ажурираните податоци?")).toBeInTheDocument();
    expect(screen.queryByText(/Датумот е променет/)).toBeNull();
    expect(screen.getByRole("button", { name: "Избери време" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Не праќај" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Прати нов потсетник" }));
    await refreshed();
    expect(fetchMock.mock.calls[0]).toEqual(["/api/couple/reminder/send-now", { method: "POST" }]);
  });

  it("resend/date reason reads like the default", () => {
    render(<ReminderHeadsUp notice={{ ...resend, reason: "date" }} />);
    expect(screen.getByText("Датумот е променет откако потсетникот беше испратен")).toBeInTheDocument();
  });

  it("after success the banner becomes the status message, which survives the refresh", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ ok: true })));
    render(<ReminderHeadsUp notice={resend} />);
    fireEvent.click(screen.getByRole("button", { name: "Не праќај" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Нов потсетник нема да се праќа.");
    expect(screen.queryByRole("region", { name: "Потсетник до гостите" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Не праќај" })).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
    await refreshed();
    expect(screen.getByRole("status")).toHaveTextContent("Нов потсетник нема да се праќа.");
  });

  it("shows the server's error in an alert and does not refresh", async () => {
    vi.stubGlobal("fetch", vi.fn(() => json({ error: "Времето мора да е во иднина." }, false)));
    render(<ReminderHeadsUp notice={headsUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Остави како што е" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Времето мора да е во иднина.");
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Остави како што е" })).toBeEnabled();
  });
});
