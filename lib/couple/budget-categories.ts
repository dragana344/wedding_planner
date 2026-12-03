export interface BudgetCategory {
  id: string;
  label: string;
}

export const BUDGET_CATEGORIES: BudgetCategory[] = [
  { id: "catering", label: "Кетеринг" },
  { id: "photography", label: "Фотографија" },
  { id: "videography", label: "Видеографија" },
  { id: "flowers_decor", label: "Цвеќиња и декор" },
  { id: "music_entertainment", label: "Музика и забава" },
  { id: "attire", label: "Облека" },
  { id: "invitations_stationery", label: "Покани и канцелариски материјал" },
  { id: "transportation", label: "Превоз" },
  { id: "other", label: "Друго" },
];

export function getBudgetCategoryLabel(id: string): string {
  return BUDGET_CATEGORIES.find((c) => c.id === id)?.label ?? "Друго";
}

function categoryIndex(categoryId: string): number {
  const idx = BUDGET_CATEGORIES.findIndex((c) => c.id === categoryId);
  return idx === -1 ? BUDGET_CATEGORIES.length : idx;
}

/** Budget lines as shown: in category order (unknown ones last), then oldest first. Used by the server read and by the page after a local change. */
export function sortBudgetItems<T extends { category: string; created_at: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const catDiff = categoryIndex(a.category) - categoryIndex(b.category);
    if (catDiff !== 0) return catDiff;
    return a.created_at.localeCompare(b.created_at);
  });
}
