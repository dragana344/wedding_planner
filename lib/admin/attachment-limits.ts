// Shared by the task forms (browser) and lib/admin/task-attachments.ts. The
// files travel inside a Server Action, and Vercel takes request bodies up to
// 4.5 MB, so the limit is on all of them together.
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENTS_TOTAL_BYTES = 4 * 1024 * 1024;

export const TOO_MANY_ATTACHMENTS_ERROR = `Најмногу ${MAX_ATTACHMENTS} прилози.`;
export const ATTACHMENTS_TOO_LARGE_ERROR = "Прилозите заедно се поголеми од 4 MB. Намалете ги или пратете ги во повеќе коментари.";

/** Why these files can't be sent, or null. */
export function attachmentsError(files: { size: number }[]): string | null {
  if (files.length > MAX_ATTACHMENTS) return TOO_MANY_ATTACHMENTS_ERROR;
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_ATTACHMENTS_TOTAL_BYTES) return ATTACHMENTS_TOO_LARGE_ERROR;
  return null;
}
