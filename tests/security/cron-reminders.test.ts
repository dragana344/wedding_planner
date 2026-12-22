import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";

const reminders = vi.hoisted(() => ({ runDueReminders: vi.fn(async (): Promise<{ eventId: string; sent: number; failed: number; error?: true }[]> => [{ eventId: "e1", sent: 3, failed: 1 }]) }));
vi.mock("@/lib/couple/reminders", () => reminders);
const headsUp = vi.hoisted(() => ({ runReminderHeadsUps: vi.fn(async () => [{ eventId: "e1", emailed: true }, { eventId: "e2", emailed: false }]) }));
vi.mock("@/lib/couple/reminder-heads-up", () => headsUp);
const autoSend = vi.hoisted(() => ({ runMenuAutoSend: vi.fn(async () => ({ sent: ["e1"], held: [] })) }));
vi.mock("@/lib/couple/menu-auto-send", () => autoSend);

import { GET, maxDuration } from "@/app/api/cron/reminders/route";
import vercelConfig from "@/vercel.json";

function req(auth?: string, extra: Record<string, string> = {}) {
  return new NextRequest("https://app.example.mk/api/cron/reminders", { headers: { ...(auth ? { authorization: auth } : {}), ...extra } });
}

afterEach(() => {
  delete process.env.CRON_SECRET;
  delete process.env.NEXT_PUBLIC_SITE_URL;
});

describe("reminders cron (A10)", () => {
  it("refuses callers without the cron secret, and when none is set", async () => {
    expect((await GET(req("Bearer x"))).status).toBe(401);
    process.env.CRON_SECRET = "s3cret";
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer wrong"))).status).toBe(401);
    expect(reminders.runDueReminders).not.toHaveBeenCalled();
  });

  it("sends due reminders with links to the public site", async () => {
    process.env.CRON_SECRET = "s3cret";
    process.env.NEXT_PUBLIC_SITE_URL = "https://kadesum.mk";
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: 1, sent: 3, failed: 1, errors: 0, headsUps: 1 });
    expect(reminders.runDueReminders).toHaveBeenCalledWith(expect.any(Date), "https://kadesum.mk", expect.any(Number));
  });

  it("gives the reminders what is left of the function's time, with a minute to finish in, whatever ran before them", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-06-01T09:07:00Z") });
    try {
      process.env.CRON_SECRET = "s3cret";
      headsUp.runReminderHeadsUps.mockImplementationOnce(async () => {
        vi.setSystemTime(new Date("2027-06-01T09:08:30Z"));
        return [];
      });
      await GET(req("Bearer s3cret"));
      const stopAt = (reminders.runDueReminders.mock.lastCall as unknown as [Date, string, number])[2];
      const cutOffAt = Date.parse("2027-06-01T09:07:00Z") + maxDuration * 1000;
      expect(cutOffAt - stopAt).toBe(60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("emails the couples' heads-ups before the reminders, and a failure there does not stop the reminders", async () => {
    process.env.CRON_SECRET = "s3cret";
    process.env.NEXT_PUBLIC_SITE_URL = "https://kadesum.mk";
    const order: string[] = [];
    headsUp.runReminderHeadsUps.mockImplementationOnce(async () => {
      order.push("heads-up");
      return [];
    });
    reminders.runDueReminders.mockImplementationOnce(async () => {
      order.push("reminders");
      return [];
    });
    await GET(req("Bearer s3cret"));
    expect(order).toEqual(["heads-up", "reminders"]);
    expect(headsUp.runReminderHeadsUps).toHaveBeenLastCalledWith(expect.any(Date), "https://kadesum.mk");

    headsUp.runReminderHeadsUps.mockRejectedValueOnce(new Error("boom"));
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: 1, sent: 3, failed: 1, errors: 0, headsUps: 0 });
  });

  it("answers 500 when an event failed as a whole, so the run shows as failed (T1.4)", async () => {
    process.env.CRON_SECRET = "s3cret";
    reminders.runDueReminders.mockResolvedValueOnce([{ eventId: "e1", sent: 2, failed: 0 }, { eventId: "e2", sent: 0, failed: 0, error: true }]);
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ events: 2, sent: 2, failed: 0, errors: 1, headsUps: 1 });
  });

  it("without a configured site, links use the Host header, never x-forwarded-host", async () => {
    process.env.CRON_SECRET = "s3cret";
    // The function may see an internal URL; the public host is the Host header.
    await GET(
      new NextRequest("http://127.0.0.1:3000/api/cron/reminders", {
        headers: { authorization: "Bearer s3cret", host: "app.example.mk", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
      }),
    );
    expect(reminders.runDueReminders).toHaveBeenLastCalledWith(expect.any(Date), "https://app.example.mk", expect.any(Number));
  });

  it("runs the menu auto-send, and a failure there does not stop the guest reminders", async () => {
    process.env.CRON_SECRET = "s3cret";
    expect((await GET(req("Bearer s3cret"))).status).toBe(200);
    expect(autoSend.runMenuAutoSend).toHaveBeenCalledWith(expect.any(Date), expect.any(String));
    autoSend.runMenuAutoSend.mockRejectedValueOnce(new Error("boom"));
    const res = await GET(req("Bearer s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: 1, sent: 3, failed: 1, errors: 0, headsUps: 1 });
  });

  it("every scheduled job asks for the whole five minutes a function may run", async () => {
    const routes: Record<string, () => Promise<{ maxDuration?: number }>> = {
      "/api/cron/reminders": () => import("@/app/api/cron/reminders/route"),
      "/api/cron/retention": () => import("@/app/api/cron/retention/route"),
      "/api/cron/storage-cleanup": () => import("@/app/api/cron/storage-cleanup/route"),
    };
    const declared = await Promise.all(vercelConfig.crons.map(async ({ path }) => [path, (await routes[path]()).maxDuration]));
    expect(Object.fromEntries(declared)).toEqual({ "/api/cron/reminders": 300, "/api/cron/retention": 300, "/api/cron/storage-cleanup": 300 });
  });

  // Vercel's Hobby plan refuses a deployment with a job that runs more than once a day.
  it("no scheduled job runs more than once a day, and none is listed twice", () => {
    const listed = vercelConfig.crons.map(({ path, schedule }) => `${path} ${schedule}`);
    for (const job of listed) expect(job).toMatch(/^\S+ \d+ \d+ \* \* \*$/);
    expect(new Set(listed).size).toBe(listed.length);
  });

  // The couple picks the hour, so a reminder may not wait for the next day: one daily job for
  // every hour from 7 to 20 UTC (08-21 in Skopje in winter, 09-22 in summer), none at night.
  it("sends the reminders in every hour of the day", () => {
    const hours = vercelConfig.crons.filter((c) => c.path === "/api/cron/reminders").map((c) => Number(c.schedule.split(" ")[1]));
    expect(hours).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  });
});
