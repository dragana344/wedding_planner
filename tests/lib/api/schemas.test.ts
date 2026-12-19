// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  agendaUpdateBody,
  answerResolveBody,
  assertUuids,
  budgetItemBody,
  contactMessageBody,
  demoRequestBody,
  guestCountBody,
  guestCreateBody,
  guestUpdateBody,
  idParams,
  invitationBody,
  isUuid,
  noteBody,
  parseInput,
  rsvpBody,
  seatingElementCreateBody,
  seatingElementUpdateBody,
  slugParams,
  supportTicketBody,
  INVALID_INPUT_ERROR,
  addManagerBody,
  changeManagerPasswordBody,
  createEventBody,
  updateEventBody,
  regenerateEventPasswordBody,
} from "@/lib/api/schemas";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@/lib/security/password";

const ID = "3f2b8c1e-9a4d-4c2e-8f1a-2b3c4d5e6f70";
const ID2 = "00000000-0000-0000-0000-000000000001";
const INJECTION = "x),menu_item_id.not.is.null";

function msg(result: ReturnType<typeof parseInput>) {
  return result.success ? null : result.error;
}

describe("one minimum password length (group A task 6)", () => {
  const short = "x".repeat(MIN_PASSWORD_LENGTH - 1);
  const ok = "x".repeat(MIN_PASSWORD_LENGTH);
  it.each([
    ["add manager", addManagerBody, (password: string) => ({ name: "Ана", password })],
    ["change manager password", changeManagerPasswordBody, (newPassword: string) => ({ currentPassword: "old", newPassword })],
    ["couple password", regenerateEventPasswordBody, (password: string) => ({ password })],
  ] as const)("%s: refuses one character short of the minimum with the shared message, accepts the minimum", (_name, schema, body) => {
    const bad = schema.safeParse(body(short));
    expect(bad.success).toBe(false);
    expect(bad.error!.issues[0].message).toBe(PASSWORD_LENGTH_ERROR);
    expect(schema.safeParse(body(ok)).success).toBe(true);
  });
});

describe("uuid helpers", () => {
  it("accepts any 8-4-4-4-12 hex id and rejects everything else", () => {
    expect(isUuid(ID)).toBe(true);
    expect(isUuid(ID2)).toBe(true);
    expect(isUuid(ID.toUpperCase())).toBe(true);
    for (const bad of [INJECTION, "", "abc", `${ID})`, `${ID},${ID2}`, 42, null, undefined]) {
      expect(isUuid(bad)).toBe(false);
    }
  });

  it("assertUuids throws on the PostgREST injection string", () => {
    expect(() => assertUuids([ID, INJECTION], "bad id")).toThrow("bad id");
    expect(() => assertUuids([ID, ID2])).not.toThrow();
  });

  it("idParams rejects non-UUID ids", () => {
    expect(idParams.safeParse({ id: ID }).success).toBe(true);
    expect(idParams.safeParse({ id: INJECTION }).success).toBe(false);
    expect(idParams.safeParse({ id: "1" }).success).toBe(false);
  });

  it("slugParams accepts base64url slugs only", () => {
    expect(slugParams.safeParse({ slug: "aB3_-xYz9Qw0" }).success).toBe(true);
    expect(slugParams.safeParse({ slug: "a,b" }).success).toBe(false);
    expect(slugParams.safeParse({ slug: "x".repeat(65) }).success).toBe(false);
  });
});

describe("parseInput", () => {
  it("uses the default message unless the schema declares its own", () => {
    expect(msg(parseInput(budgetItemBody, { category: "nope", name: "x" }, "DEFAULT"))).toBe("DEFAULT");
    expect(msg(parseInput(guestCountBody, { guest_count_estimate: -1 }, "DEFAULT"))).toBe(
      "Бројот на гости мора да биде не-негативен број.",
    );
    expect(msg(parseInput(guestCountBody, null, "DEFAULT"))).toBe("Неважечко JSON тело");
  });
});

describe("seating schemas", () => {
  const valid = {
    event_id: "someone-elses-event",
    room_id: ID,
    element_type: "table",
    table_type_id: ID2,
    x_cm: 150.5,
    y_cm: 0,
    width_cm: 200,
    length_cm: 150,
    label: "Маса",
  };

  it("drops fields that are not whitelisted (event_id, id, rotation, anything else)", () => {
    const r = seatingElementCreateBody.safeParse({ ...valid, id: ID, rotation_deg: 45, is_admin: true });
    expect(r.success).toBe(true);
    expect(Object.keys(r.data!).sort()).toEqual(
      ["element_type", "label", "length_cm", "room_id", "table_type_id", "width_cm", "x_cm", "y_cm"].sort(),
    );
  });

  it("rejects bad element types, ids and sizes", () => {
    expect(seatingElementCreateBody.safeParse({ ...valid, element_type: "wall" }).success).toBe(false);
    expect(seatingElementCreateBody.safeParse({ ...valid, room_id: INJECTION }).success).toBe(false);
    expect(seatingElementCreateBody.safeParse({ ...valid, width_cm: 0 }).success).toBe(false);
    expect(seatingElementCreateBody.safeParse({ ...valid, label: "x".repeat(201) }).success).toBe(false);
  });

  it("keeps the unknown-type message for element updates", () => {
    expect(msg(parseInput(seatingElementUpdateBody, { type: "teleport" }, INVALID_INPUT_ERROR))).toBe(
      "Непознат тип на ажурирање.",
    );
    expect(seatingElementUpdateBody.safeParse({ type: "rotation", rotation_deg: 90 }).success).toBe(true);
    expect(seatingElementUpdateBody.safeParse({ type: "position", x_cm: "1", y_cm: 2 }).success).toBe(false);
  });
});

describe("answer resolve (0184)", () => {
  it("takes an optional apply/link mode for a guest, nothing else", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(answerResolveBody.safeParse({ action: "guest", guest_id: id }).success).toBe(true);
    expect(answerResolveBody.safeParse({ action: "guest", guest_id: id, mode: "link" }).success).toBe(true);
    expect(answerResolveBody.safeParse({ action: "guest", guest_id: id, mode: "apply" }).success).toBe(true);
    expect(answerResolveBody.safeParse({ action: "guest", guest_id: id, mode: "merge" }).success).toBe(false);
  });
});

describe("guest schemas", () => {
  const guest = { full_name: "Ана Петровска", phone: null, party_size: 2, notes: null, side: "bride" };

  it("accepts the body the guest form sends", () => {
    expect(guestCreateBody.safeParse(guest).success).toBe(true);
    expect(guestCreateBody.safeParse({ ...guest, side: null }).success).toBe(true);
  });

  it("rejects party_size outside 1..100 or not an integer", () => {
    for (const party_size of [0, -2, 101, 2.5, "2"]) {
      expect(guestCreateBody.safeParse({ ...guest, party_size }).success).toBe(false);
    }
  });

  it("rejects over-long names and notes", () => {
    expect(guestCreateBody.safeParse({ ...guest, full_name: "x".repeat(201) }).success).toBe(false);
    expect(guestCreateBody.safeParse({ ...guest, notes: "x".repeat(5001) }).success).toBe(false);
  });

  it("rejects bad rsvp_status / side enums", () => {
    expect(guestUpdateBody.safeParse({ type: "status", rsvp_status: "confirmed" }).success).toBe(true);
    expect(guestUpdateBody.safeParse({ type: "status", rsvp_status: "maybe" }).success).toBe(false);
    expect(guestUpdateBody.safeParse({ type: "side", side: "groom" }).success).toBe(true);
    expect(guestUpdateBody.safeParse({ type: "side", side: "left" }).success).toBe(false);
    expect(guestCreateBody.safeParse({ ...guest, side: "left" }).success).toBe(false);
  });

  it("does not let a typed body with bad fields fall through to a full edit", () => {
    expect(guestUpdateBody.safeParse({ type: "status", rsvp_status: "maybe", ...guest }).success).toBe(false);
    expect(agendaUpdateBody.safeParse({ type: "move", direction: "sideways", title: "x" }).success).toBe(false);
  });
});

describe("other couple schemas", () => {
  it("budget: enforces the category enum and non-negative money", () => {
    const item = { category: "catering", custom_label: null, name: "Торта", estimated_amount: 100, paid_amount: 0 };
    expect(budgetItemBody.safeParse(item).success).toBe(true);
    expect(budgetItemBody.safeParse({ ...item, category: "yacht" }).success).toBe(false);
    expect(budgetItemBody.safeParse({ ...item, paid_amount: -1 }).success).toBe(false);
  });

  it("invitation: bounds the template id and enforces the 300-char message cap", () => {
    expect(invitationBody.safeParse({ template_id: "rustic", message: null }).success).toBe(true);
    expect(invitationBody.safeParse({ template_id: "", message: null }).success).toBe(false);
    expect(invitationBody.safeParse({ template_id: "a b", message: null }).success).toBe(false);
    expect(invitationBody.safeParse({ template_id: "x".repeat(65), message: null }).success).toBe(false);
    expect(invitationBody.safeParse({ template_id: "rustic", message: "x".repeat(301) }).success).toBe(false);
  });

  it("invitation: font and palette are only the approved ids, null (template's own) or left out (0222)", () => {
    const ok = (extra: object) => invitationBody.safeParse({ template_id: "rustic", message: null, ...extra }).success;
    expect(ok({})).toBe(true);
    expect(ok({ font_id: null, palette_id: null })).toBe(true);
    expect(ok({ font_id: "serif", palette_id: "sage" })).toBe(true);
    expect(ok({ font_id: "Comic Sans" })).toBe(false);
    expect(ok({ palette_id: "neon" })).toBe(false);
    expect(ok({ font_id: "" })).toBe(false);
  });

  it("notes: accepts the autosave body and caps content", () => {
    expect(noteBody.safeParse({ title: null, content: "" }).success).toBe(true);
    expect(noteBody.safeParse({ title: null, content: "x".repeat(50_001) }).success).toBe(false);
  });
});

describe("public schemas", () => {
  it("rsvp: accepts the form body and enforces party_size 1..100", () => {
    expect(rsvpBody.safeParse({ full_name: "Ана", status: "confirmed", party_size: 3 }).success).toBe(true);
    expect(rsvpBody.safeParse({ full_name: "Ана", status: "later" }).success).toBe(true);
    expect(rsvpBody.safeParse({ full_name: "Ана", attending: false, party_size: 1 }).success).toBe(true);
    expect(rsvpBody.safeParse({ full_name: "Ана", status: "confirmed", party_size: 0 }).success).toBe(false);
    expect(rsvpBody.safeParse({ full_name: "Ана", status: "confirmed", party_size: 101 }).success).toBe(false);
    expect(msg(parseInput(rsvpBody, { full_name: "Ана" }, "D"))).toBe("Внесете име и одговор.");
  });

  it("contact: keeps the required message and caps lengths", () => {
    expect(contactMessageBody.safeParse({ name: "A", email: "a@b.mk", message: "hi" }).success).toBe(true);
    expect(msg(parseInput(contactMessageBody, { name: " ", email: "a@b.mk", message: "hi" }, "D"))).toBe(
      "Внесете име, е-пошта и порака.",
    );
    expect(msg(parseInput(contactMessageBody, { name: "A", email: "a@b.mk", message: "x".repeat(5001) }, "D"))).toBe(
      "Името, е-поштата или пораката се предолги.",
    );
  });

  it("demo request: requires name, venue, city, phone and email; the message is optional", () => {
    const base = { name: "Ана", venue_name: "Ресторан Езеро", city: "Охрид", phone: "070 123 456", email: "ana@example.com" };
    expect(demoRequestBody.safeParse(base).success).toBe(true);
    expect(demoRequestBody.safeParse({ ...base, message: "Имаме две сали." }).success).toBe(true);
    expect(msg(parseInput(demoRequestBody, { ...base, city: " " }, "D"))).toBe("Внесете име, локал, град, телефон и е-пошта.");
    expect(msg(parseInput(demoRequestBody, { ...base, phone: undefined }, "D"))).toBe("Внесете име, локал, град, телефон и е-пошта.");
    expect(msg(parseInput(demoRequestBody, { ...base, message: "x".repeat(5001) }, "D"))).toBe("Името, е-поштата или пораката се предолги.");
    expect(demoRequestBody.safeParse({ ...base, phone: "1".repeat(51) }).success).toBe(false);
  });

  it("demo request: the email must be a real address, trimmed, at most 254 characters", () => {
    const base = { name: "Ана", venue_name: "Ресторан Езеро", city: "Охрид", phone: "070 123 456", email: "ana@example.com" };
    expect(demoRequestBody.parse({ ...base, email: "  ana@example.com " }).email).toBe("ana@example.com");
    expect(msg(parseInput(demoRequestBody, { ...base, email: "не-е-пошта" }, "D"))).toBe("Внесете важечка е-пошта.");
    expect(msg(parseInput(demoRequestBody, { ...base, email: "ana@" }, "D"))).toBe("Внесете важечка е-пошта.");
    expect(msg(parseInput(demoRequestBody, { ...base, email: "  " }, "D"))).toBe("Внесете име, локал, град, телефон и е-пошта.");
    expect(msg(parseInput(demoRequestBody, { ...base, email: undefined }, "D"))).toBe("Внесете име, локал, град, телефон и е-пошта.");
    expect(msg(parseInput(demoRequestBody, { ...base, email: `${"a".repeat(250)}@b.mk` }, "D"))).toBe("Името, е-поштата или пораката се предолги.");
  });

  it("support ticket: requires name, problem and description, and caps lengths", () => {
    expect(supportTicketBody.safeParse({ name: "А", problem: "Не работи", description: "детали" }).success).toBe(true);
    expect(msg(parseInput(supportTicketBody, { name: " ", problem: "x", description: "x" }, "D"))).toBe(
      "Внесете име, проблем и опис.",
    );
    expect(supportTicketBody.safeParse({ name: "А", problem: "x".repeat(201), description: "x" }).success).toBe(false);
    expect(supportTicketBody.safeParse({ name: "А", problem: "x", description: "x".repeat(5001) }).success).toBe(false);
  });
});

describe("location map links (SEC-025 SR-11)", () => {
  it("accepts web links and empty values, refuses other schemes", async () => {
    const { locationBody } = await import("@/lib/api/schemas");
    for (const ok of ["https://maps.app.goo.gl/abc", "http://example.com", "", null]) {
      expect(locationBody.safeParse({ label: "Сала", map_url: ok }).success, String(ok)).toBe(true);
    }
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://x"]) {
      expect(locationBody.safeParse({ label: "Сала", map_url: bad }).success, bad).toBe(false);
    }
  });
});

describe("event times (0191)", () => {
  const create = {
    couple_names: "Ана и Марко",
    event_date: "2031-06-01",
    start_time: "19:00",
    end_time: "02:00",
    room_ids: [],
    menu_template_ids: [],
    contacts: { contact_email: "a@example.com", contact_phone: "070 123 456" },
    credentials: { username: "ana-marko", password: "a-strong-password" },
  };
  const parse = (v: unknown) => parseInput(createEventBody, v, "Неважечки податоци за настанот.");

  it("a new event needs a start and an end time, said in plain words", () => {
    expect(parse(create).success).toBe(true);
    expect(parse({ ...create, end_time: "02:00:00" }).success).toBe(true);
    for (const missing of [null, undefined, "", "25:00"]) {
      expect(parse({ ...create, end_time: missing })).toEqual({ success: false, error: "Внесете крај на настанот." });
      expect(parse({ ...create, start_time: missing })).toEqual({ success: false, error: "Внесете почеток на настанот." });
    }
  });

  it("a total price of 0 is a price: no deposit can be above it (T1.3)", () => {
    expect(parse({ ...create, total_price: 0, deposit_paid: 100 })).toEqual({ success: false, error: "Капарот не може да биде поголем од вкупната цена." });
    expect(parse({ ...create, total_price: 0, deposit_paid: 0 }).success).toBe(true);
    expect(parse({ ...create, total_price: null, deposit_paid: 100 }).success).toBe(true);
  });

  it("an edit may still carry no times (an older event; the database asks for them when the date, hours or halls change)", () => {
    const update = {
      couple_names: "Ана и Марко", event_date: "2031-06-01", start_time: null, end_time: null, status: "confirmed",
      event_type: "wedding", guest_count_estimate: 100, room_ids: [], added_menu_ids: [], removed_menu_ids: [],
      seating_self_edit_enabled: null,
    };
    expect(parseInput(updateEventBody, update, "x").success).toBe(true);
  });
});
