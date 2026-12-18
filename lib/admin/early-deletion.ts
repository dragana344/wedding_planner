/** Why a venue may be deleted before its scheduled date (T0.7). Kept in the audit log. Client-safe. */
export const EARLY_DELETION_REASONS = ["venue_request", "test_venue", "opened_by_mistake"] as const;
export type EarlyDeletionReason = (typeof EARLY_DELETION_REASONS)[number];
export const EARLY_DELETION_LABELS: Record<EarlyDeletionReason, string> = {
  venue_request: "Локалот побара бришење веднаш",
  test_venue: "Пробен локал",
  opened_by_mistake: "Отворен по грешка",
};
