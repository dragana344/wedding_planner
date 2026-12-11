// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  configured: vi.fn(() => true),
  send: vi.fn(async () => undefined),
  audit: vi.fn(async () => undefined),
  told: 0,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/email", () => ({ emailConfigured: m.configured, sendEmail: m.send }));
vi.mock("@/lib/audit", () => ({ recordAudit: m.audit }));
vi.mock("@/lib/couple/reminder-heads-up", () => ({ eventEmailRecipients: vi.fn(async () => ["a@example.test", "b@example.test"]) }));
vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => ({
      select: () =>
        table === "audit_log"
          ? { eq: () => ({ eq: () => ({ gte: async () => ({ count: m.told, error: null }) }) }) }
          : { eq: () => ({ single: async () => ({ data: { couple_names: "Ана и Марко" }, error: null }) }) },
    }),
  }),
}));

import { autoSendHeldMessage, notifyAutoSendHeld } from "@/lib/couple/menu-auto-hold";

beforeEach(() => {
  vi.clearAllMocks();
  m.configured.mockReturnValue(true);
  m.send.mockResolvedValue(undefined);
  m.told = 0;
});

describe("the email that the automatic numbers are waiting", () => {
  it("says how many wait and where to resolve them", () => {
    const message = autoSendHeldMessage({ coupleNames: "Ана и Марко", waiting: 2, link: "https://x.test/couple/guests" });
    expect(message.subject).toContain("Ана и Марко");
    expect(message.text).toContain("2 потврдени одговори чекаат");
    expect(message.text).toContain("https://x.test/couple/guests");
  });

  it("goes to every recipient once, and is marked only after one got through", async () => {
    await notifyAutoSendHeld("e1", 1, "https://x.test");
    expect(m.send).toHaveBeenCalledTimes(2);
    expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "menu_auto_send_held", eventId: "e1" }));

    vi.clearAllMocks();
    m.told = 1;
    await notifyAutoSendHeld("e1", 1, "https://x.test");
    expect(m.send).not.toHaveBeenCalled();
  });

  it("tries again next time when no email got through or email is off", async () => {
    m.send.mockRejectedValue(new Error("down"));
    await notifyAutoSendHeld("e1", 1, "https://x.test");
    expect(m.audit).not.toHaveBeenCalled();
    m.configured.mockReturnValue(false);
    m.send.mockClear();
    await notifyAutoSendHeld("e1", 1, "https://x.test");
    expect(m.send).not.toHaveBeenCalled();
  });
});
