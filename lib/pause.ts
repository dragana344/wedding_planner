/** Waits. A module of its own, so tests of long sends can put a clock or nothing in its place. */
export function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
