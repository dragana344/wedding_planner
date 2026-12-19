// Column classification for the DATA-005 privacy guard (privacy_guard.test.ts)
// and the erasure checks (privacy.test.ts).
//
// Source of truth: docs/production/DATA-MAP.md.
//
//   personal  identifies or describes a person; exported, and gone after the
//             subject's erasure (event erasure or account deletion)
//   context   personal only in context (dates, finance, party sizes); exported,
//             KEPT on event erasure so the venue's calendar and reports stay
//             intact (owner decision, see docs/production/RETENTION.md), gone
//             on account deletion
//   secret    credentials and access tokens; never exported, gone after erasure
//   none      not personal

export type ColumnClass = "personal" | "context" | "secret" | "none";

const P = "personal" as const;
const C = "context" as const;
const S = "secret" as const;
const N = "none" as const;

export const COLUMN_CLASSIFICATION: Record<string, Record<string, ColumnClass>> = {
  // manager_name (0133): which elevated manager performed a gated action — names a person, same as event_changes.changed_by,
  // but audit_log is append-only (0042) so, unlike that table, it is never nulled by erasure — same accepted exception
  // already applied to this table's actor_id, and why both are left out of privacy.test.ts's blanket erasure checks below.
  // Internal tasks between platform admins (0150) — the team's own working notes, about no venue or couple
  // account, so no erasure path; same reasoning as audit_log's admin rows.
  admin_task_comments: { id: N, task_id: N, author_id: N, body: N, created_at: N, attachment_paths: N },
  admin_tasks: {
    id: N, created_by: N, assigned_to: N, title: N, description: N, status: N, created_at: N, updated_at: N, completed_at: N,
    created_by_unread: N, assigned_to_unread: N, attachment_paths: N,
  },
  // 0178: staff Auth users still to delete after their venue was deleted. Only ids (the Auth row holds the email, and is
  // what the retry removes); service role only.
  auth_user_deletion_retries: { user_id: N, venue_id: N, attempts: N, last_error: N, created_at: N, last_attempt_at: N },
  // 0188: staff_name is the venue's own staff member's typed name (like manager_name); actor_name = whichever is set.
  // details.changes holds dates, times, halls, statuses, money and counts only — names/contacts as "changed" (lib/venue/audit-changes.ts).
  audit_log: {
    id: N, occurred_at: N, actor_type: N, actor_id: C, action: N, venue_id: N, event_id: N, target_id: N, request_id: N, details: N,
    manager_name: P, staff_name: P, actor_name: P,
  },
  contact_submissions: { id: N, name: P, email: P, message: P, created_at: C, status: N, handled_at: N, kind: N },
  couple_sessions: { token: S, event_id: N, created_at: N, expires_at: N, organizer_id: N },
  event_albums: { event_id: N, public_token: S, retention_notice_sent_at: N, created_at: N },
  // updated_at (0202): the row's version stamp for the "someone else changed this" check — a system time.
  event_agenda_items: { id: N, event_id: N, time: C, title: P, notes: P, location: P, address: P, map_url: P, sort_order: N, created_at: N, updated_at: N,
    // 0211: the item's photo (a file in the private event-media bucket, personal like the invitation photo); who the item is for (not personal).
    photo_path: P, audience: N },
  // updated_at (0201): the item's version stamp (a stale edit is refused), nobody's data.
  event_budget_items: {
    id: N, event_id: N, category: C, custom_label: P, name: P, estimated_amount: C, paid_amount: C, created_at: N,
    paid_by: P, payment_date: C, notes: P, updated_at: N,
  },
  // 0201: an item's payments. Who paid and the note are typed free text (names); the amount and the day are the
  // couple's own finance, like the item's amounts. Deleted with the item, so with the event on every erasure.
  event_budget_payments: { id: N, item_id: N, event_id: N, amount: C, paid_on: C, paid_by: P, note: P, created_at: N, updated_at: N },
  event_checklist_items: { id: N, event_id: N, title: P, due_date: C, is_done: N, created_at: N, updated_at: N },
  event_checklist_subtasks: { id: N, checklist_item_id: N, title: P, is_done: N, created_at: N, updated_at: N },
  // 0125. old/new values are context (kept on erasure: the log is the event's
  // history), except the contact section's, which erasure nulls explicitly.
  // changed_by / seen_by / reminded_by name a manager or organizer.
  event_changes: {
    id: N, event_id: N, section: N, side: N, changed_by: P, field: N, old_value: C, new_value: C, changed_at: N,
  },
  event_change_seen: { event_id: N, viewer: N, section: N, seen_up_to: N, seen_by: P },
  event_couple_reminders: { id: N, event_id: N, reminded_at: N, reminded_by: P },
  event_co_organizers: {
    id: N, event_id: N, side: P, username: P, password_hash: S, failed_attempts: N, locked_until: N, created_at: N,
    // 0217: a full organizer's own contact details (erased with the row).
    access: N, full_name: P, email: P, phone: P, party: N,
  },
  event_reminders: { event_id: N, send_at: C, status: N, sent_at: C, sent_count: N, updated_at: N, date_change_note: N, confirmed_send_at: N, heads_up_emailed_for: N },
  event_credentials: { event_id: N, username: P, password_hash: S, failed_attempts: N, locked_until: N, created_at: N, retired_at: N },
  event_feature_overrides: {
    event_id: N, feature_key: N, enabled: N, limit_override: N, limit_value: N, note: C, updated_at: N, updated_by: N,
  },
  event_guests: {
    id: N, event_id: N, full_name: P, phone: P, party_size: C, rsvp_status: C, notes: P, created_at: N, side: P,
    rsvp_changed_via_link_at: C, rsvp_previous_status: C, invite_token: S, email: P, allergies: P,
    children_count: C, rsvp_comment: P, invitation_sent_at: C, invitation_channel: C, reminder_sent_at: C,
    // 0223: when the last reminder to the guest failed; which version of the reminder they were sent (a hash, no names).
    reminder_failed_at: C, reminder_sent_for: C,
    // 0179: names of the people coming with the guest; the couple's invited number.
    household_names: P, invited_party_size: C,
    // 0181: children eating no adult menu (a party number, like children_count); when the venue's menu change asked
    // the guest to choose again (a system time).
    no_meal_count: C, menu_rechoose_at: N,
    // 0202: the guest's version stamp for the "someone else changed this" check (a system time).
    updated_at: N,
    // 0209: whether the couple typed the guest in by hand (not personal: a flag about how the row was made).
    added_manually: N,
    // 0211: whether the guest is with the couple all day or only at the restaurant (a flag about the invitation, not personal).
    attendance: N,
    // 0229: free-text group / family name — a family name, so personal; exported with the guest row and erased with it.
    group_name: P,
  },
  // 0179: every RSVP answer on its own. The typed name/phone, health and free-text fields are personal, and so
  // are before/after (they copy allergies, menus and household names); erased with the event.
  event_rsvp_answers: {
    id: N, event_id: N, guest_id: N, source: N, full_name: P, phone: P, status: C, party_size: C, children_count: C,
    menu_counts: P, allergies: P, comment: P, household_names: P, match: N, review_state: N, before: P, after: P,
    created_at: C, resolved_at: N, resolved_by: N,
    // 0180: why a pending answer waits (e.g. the guest limit) — a system reason, names nobody.
    review_reason: N,
    // 0181: of the answer's children, those eating no adult menu.
    no_meal_count: C,
  },
  event_greetings: {
    id: N, event_id: N, guest_id: N, first_name: P, last_name: P, message: P, video_path: P, video_bytes: N, hidden_at: N, created_at: N,
    // 0180: the pending answer a greeting was sent with (a link, like guest_id).
    rsvp_answer_id: N,
    // 0238: when the couple was warned that it will be deleted (like event_albums).
    retention_notice_sent_at: N,
  },
  event_invitations: { event_id: N, template_id: N, font_id: N, palette_id: N, message: P, photo_path: P, public_slug: S, created_at: N, updated_at: N },
  event_layout_elements: {
    id: N, event_id: N, room_id: N, element_type: N, table_type_id: N, x_cm: N, y_cm: N, width_cm: N, length_cm: N,
    rotation_deg: N, label: P, created_at: N, group_id: N, table_role: N, shape: N,
  },
  event_locations: { id: N, event_id: N, label: P, address: P, map_url: P, sort_order: N, created_at: N, updated_at: N },
  event_guest_menu_counts: { guest_id: N, menu_template_id: N, count: P },
  // sent_by is always the fixed "Младенците"; seen_by is the venue manager's name.
  // allergy_summary/allergy_notes (0131) carry guest-identifying dietary/health info.
  event_menu_submissions: {
    id: N, event_id: N, sent_at: N, sent_by: N, counts: C, menu_titles: N, total: C, seen_at: N, seen_by: P,
    source: N, unanswered: C, allergy_summary: P, allergy_notes: P,
    // 0181: "Деца без оброк" — an aggregate number, like total.
    no_meal_count: C,
    // 0182: the estimated part of a sending — aggregate numbers, like counts/total. allergy_key is a keyed
    // fingerprint of the allergy notes (no text, but derived from health data): cleared on erasure (0183).
    estimated_counts: C, estimated_total: C, allergy_key: P, estimated_people: C,
  },
  event_menu_templates: { event_id: N, menu_template_id: N },
  event_notes: { id: N, event_id: N, title: P, content: P, created_at: N, updated_at: N },
  event_rooms: { event_id: N, room_id: N, layout_initialized_at: N },
  // uploader_device (0200): a pseudonymous id — the keyed, per-event hash of the album page's device cookie
  // (lib/media/device.ts), never the cookie's id. It groups one guest's uploads, so it is personal; it goes with
  // the row on erasure; the venue export holds no album rows at all.
  event_photos: {
    id: N, event_id: N, storage_path: P, bytes: N, mime: N, width: N, height: N, uploader_name: P, consent_at: N, hidden_at: N,
    created_at: N, uploader_device: P,
  },
  event_seat_assignments: {
    id: N, event_id: N, room_id: N, layout_element_id: N, seat_number: N, guest_id: N, guest_name: P, updated_at: N,
  },
  event_showcase_photos: { id: N, event_id: N, photo_path: P, created_at: N },
  // snapshot can carry a guest-naming table label, same reasoning as event_layout_elements.label (P);
  // created_by/responded_by are manager names (P, like every other manager-name column this session);
  // note is a manager's own free-text reason, same C treatment as venues.blocked_reason.
  event_seating_proposals: {
    id: N, event_id: N, room_id: N, proposed_by: N, snapshot: P, status: N, note: C,
    created_by: P, created_at: N, responded_at: N, responded_by: P,
  },
  // 0187: what stays of a hard-deleted event for the venue's reports — date, type, halls, status, money and
  // a guest number, no names or contacts. Context like the same columns on events; gone with the venue account.
  deleted_event_records: {
    id: N, venue_id: N, event_id: N, event_date: C, event_type: C, seating_mode: N, status: C, room_ids: N,
    total_price: C, deposit_paid: C, amount_paid: C, guests: C, guests_source: N, guests_estimated: C, deleted_at: N,
  },
  events: {
    id: N, venue_id: N, couple_names: P, event_date: C, guest_count_estimate: C, created_at: N,
    // 0225: version stamps of the contact details and the guest-count estimate (a stale edit is refused).
    contact_updated_at: N, guest_count_updated_at: N,
    layout_undo_snapshot: P, contact_email: P, contact_email_2: P, contact_phone: P, start_time: C, end_time: C,
    // 0182: the per-guest price and contracted guests behind total_price — finance, like it.
    price_per_guest: C, contracted_guests: C,
    status: C, event_type: C, seating_draft: P, seating_draft_undo: P, seating_confirmed_at: N, total_price: C,
    // 0187: "Платено вкупно" — finance, like total_price/deposit_paid.
    amount_paid: C,
    // 0234: the confirmed guests' number, kept by the erasure for the reports.
    confirmed_guests_at_erasure: C,
    // 0188: when the nightly job completed it (so it does so only once).
    auto_completed_at: N,
    deposit_paid: C, checklist_seeded_at: N, agenda_seeded_at: N, personal_data_erased_at: N, seating_history: P, layout_history: P, seating_rev: N,
    // Project A (0136/0137): seating_mode/self_edit are plain venue config; seating_baseline is a frozen
    // copy of the room's own standard layout at creation, same N classification as room_layout_elements.label.
    seating_mode: N, seating_baseline: N, seating_self_edit_enabled: N,
    // System flag (0125): whether the couple has ever logged in.
    couple_first_login_at: N,
    // 0148: the free-text label shown in place of "Друго", same class as event_type.
    event_type_label: C,
    // 0227: the couple's colour theme id (a pick from an approved list): look only, no personal data.
    theme_id: N,
    // 0180: the venue's answer deadline for this event — a planning date like event_date.
    rsvp_deadline: C,
    // 0170: couple-access end dates (cancellation / admin extension) — dates only.
    couple_access_until: N, couple_access_extended_until: N,
  },
  menu_items: {
    id: N, course: N, name: N, allergen_tags: N, is_vegetarian: N, is_vegan: N, created_at: N, price: N, photo_path: N,
    venue_id: N, tiers: N,
  },
  menu_template_items: { menu_template_id: N, menu_item_id: N },
  // archived_at (0181): a package taken off the venue's list but kept on the events that use it.
  menu_templates: { id: N, venue_id: N, name: N, description: N, created_at: N, event_id: N, archived_at: N },
  plan_features: { plan_id: N, feature_key: N, enabled: N, limit_value: N },
  plans: { id: N, name: N, description: N, sort_order: N, is_default: N, is_public: N, created_at: N },
  platform_settings: { id: N, maintenance_mode: N, updated_at: N, updated_by: N },
  pricing_cards: { id: N, name: N, price: N, period: N, features: N, is_featured: N, is_published: N, sort_order: N, created_at: N, updated_at: N },
  rate_limits: { key: N, window_start: N, hits: N },
  reservation_tables: { reservation_id: N, layout_element_id: N, span: N, active: N },
  reservations: {
    id: N, venue_id: N, room_id: N, guest_name: P, phone: P, email: P, date: C, start_time: C, end_time: C,
    party_size: C, status: C, event_type: C, note: P, created_at: N,
    // The venue staff member (waiter/barista) who took the booking, not the
    // dining guest — outside the scope of this guest's export/erasure.
    server_name: N,
    // Project B §1: links a mini-event's table claim to its event — the FK
    // itself names nothing; guest_name/phone above are what carry the
    // couple's identity (erase_event_personal_data anonymizes them there).
    event_id: N,
  },
  room_fixed_elements: {
    id: N, room_id: N, element_type: N, x_cm: N, y_cm: N, width_cm: N, height_cm: N, rotation_deg: N, label: N, created_at: N,
  },
  room_layout_elements: {
    id: N, room_id: N, element_type: N, table_type_id: N, x_cm: N, y_cm: N, width_cm: N, length_cm: N, rotation_deg: N,
    label: N, created_at: N, group_id: N, table_role: N, shape: N, archived_at: N,
  },
  // snapshot holds the same shape as room_fixed_elements/room_layout_elements, both N — no guest data, room presets are venue-owned.
  room_layout_presets: { id: N, room_id: N, name: N, snapshot: N, created_at: N, updated_at: N },
  rooms: { id: N, venue_id: N, name: N, layout_scale_px_per_meter: N, layout_zones: N, created_at: N, width_cm: N, height_cm: N, layout_history: N, address: N, map_url: N, archived_at: N },
  storage_cleanup_queue: { id: N, bucket: N, path: N, queued_at: N },
  support_tickets: {
    id: N, venue_id: N, event_id: N, submitted_by: N, name: P, problem: P, description: P, status: N,
    resolved_at: N, created_at: N, awaiting_admin: N, requester_unread: N, last_message_at: N,
    // 0206: a couple's ticket goes to the venue first; forwarded_by is the venue manager who passed it to the admin.
    routed_to: N, forwarded_at: N, forwarded_by: P, venue_unread: N,
  },
  // A ticket's thread (0150): the requester's, the team's and (0206) the venue's replies — free text, same as the
  // ticket's description; author_name is the venue person who answered.
  support_ticket_messages: { id: N, ticket_id: N, author: N, admin_user_id: N, author_name: P, body: P, created_at: N },
  table_types: { id: N, room_id: N, name: N, shape: N, seats: N, width_cm: N, length_cm: N, quantity: N, created_at: N },
  // Admin-curated vendor directory (0142) — no account, no erasure path, same as pricing_cards: a business's
  // public contact info here (unlike a venue's own) isn't tied to a platform account at all.
  vendor_partners: {
    id: N, category: N, name: N, city: N, short_description: N, full_description: N, cover_photo_path: N,
    gallery_photo_paths: N, phone: N, viber_phone: N, whatsapp_phone: N, website_url: N, instagram_url: N,
    facebook_url: N, is_featured: N, created_at: N, updated_at: N,
  },
  venue_feature_overrides: {
    venue_id: N, feature_key: N, enabled: N, limit_override: N, limit_value: N, note: C, updated_at: N, updated_by: N,
  },
  // 0205: payments the platform admin records by hand — the platform's own billing record about the venue, not
  // guest/couple data. The note is the admin's own text (C, like venues.blocked_reason); created_by is an admin's
  // user id. Goes with the venue (on delete cascade).
  venue_payments: {
    id: N, venue_id: N, received_on: N, amount: N, period_from: N, period_to: N, note: C, created_at: N, created_by: N,
    // 0208: the venue's name, kept with the payment after the venue is deleted (accounting).
    venue_name: P,
  },
  venue_managers: {
    id: N, venue_id: N, name: P, password_hash: S, is_owner: N, failed_attempts: N, locked_until: N, created_at: N,
    // System-set flag timestamp (support reset the password) — no personal content.
    password_reset_notice_at: N,
  },
  venue_manager_elevations: { token: S, venue_id: N, manager_id: N, manager_name: P, created_at: N, expires_at: N, layout_unlocked_at: N },
  venue_login_alerts: { id: N, venue_id: N, user_id: N, kind: N, previous_email: P, changed_at: N, notified_at: N },
  venue_staff: { user_id: P, venue_id: N },
  venues: {
    id: N, name: P, created_at: N, layout_lock_password_hash: S, terms_version: N, terms_accepted_at: N,
    address: P, phone: P, logo_path: N, brand_color: N,
    // 0215: optional contact e-mail and website shown on the couple's "Благодарност" screen — personal for a sole trader, like address/phone.
    contact_email: P, website: P,
    plan_id: N, blocked_at: N, blocked_reason: C,
    couple_seating_self_edit_enabled: N,
    // 0180: the venue-wide answer deadline (days before the event) — venue config.
    rsvp_deadline_days: N,
    // 0172: admin-scheduled deletion date and the scheduling admin's user id (platform staff, not a venue/couple subject).
    deletion_scheduled_for: N, deletion_scheduled_by: N,
    // 0205: manual billing and the restriction level — the platform's own business data about the venue.
    // restriction_reason is the admin's own text, same C treatment as blocked_reason.
    billing_period: N, paid_until: N, restriction: N, restriction_reason: C, restricted_at: N,
  },
};
