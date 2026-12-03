/** Minutes after midnight of "HH:MM" or "HH:MM:SS". */
export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
