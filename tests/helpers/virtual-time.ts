import { vi } from "vitest";

/** A clock that stands still until `timed` moves it, for code that waits minutes. */
export function startVirtualTime(now: Date): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now });
}

/** Runs `work` on the virtual clock and says how long it took there. */
export async function timed<T>(work: () => Promise<T>): Promise<{ value: T; tookMs: number }> {
  const start = Date.now();
  let done = false;
  const result = work().finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(50);
  return { value: await result, tookMs: Date.now() - start };
}
