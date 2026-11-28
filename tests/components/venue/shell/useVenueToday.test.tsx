import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useVenueToday } from "@/components/venue/shell/useVenueToday";

// Decision 8: Резервации and Настани use Skopje's date and notice when it changes.

afterEach(() => {
  vi.useRealTimers();
});

describe("useVenueToday", () => {
  it("is Skopje's date, not the device's (23:30 UTC is already tomorrow there)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T23:30:00Z"));
    const { result } = renderHook(() => useVenueToday());
    expect(result.current).toBe("2026-11-20");
  });

  it("moves on at Skopje's midnight while the screen stays open", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-19T22:59:00Z")); // 23:59 in Skopje
    const { result } = renderHook(() => useVenueToday());
    expect(result.current).toBe("2026-11-19");
    act(() => {
      vi.advanceTimersByTime(2 * 60 * 1000);
    });
    expect(result.current).toBe("2026-11-20");
  });

  it("re-reads the date when the tab comes back (timers may not have run)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-19T10:00:00Z"));
    const { result } = renderHook(() => useVenueToday());
    expect(result.current).toBe("2026-11-19");
    vi.setSystemTime(new Date("2026-11-21T08:00:00Z"));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(result.current).toBe("2026-11-21");
    vi.setSystemTime(new Date("2026-11-22T08:00:00Z"));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current).toBe("2026-11-22");
  });
});
