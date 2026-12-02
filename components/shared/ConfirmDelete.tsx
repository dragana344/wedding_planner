// Group D decision 2: every delete on the couple's lists asks first, the same
// way deleting a guest always has — the browser's own confirm box (focus
// starts on its cancel button, Escape cancels, nothing on the page moves).
// One place for the wording so every list asks the same question.

/**
 * "Да се избрише „<наслов>“?" — true when the person confirms. `fallback`
 * names the thing when it has no title of its own (e.g. "белешката").
 * `detail` is one more sentence about what goes with it (e.g. a budget
 * line's payments).
 */
export function confirmDelete(title: string | null | undefined, fallback = "ова", detail?: string): boolean {
  const name = (title ?? "").trim();
  return window.confirm(`Да се избрише ${name ? `„${name}“` : fallback}?${detail ? ` ${detail}` : ""}`);
}
