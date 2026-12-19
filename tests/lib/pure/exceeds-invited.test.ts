import { describe, it, expect } from "vitest";
import { exceedsInvited } from "@/lib/couple/rsvp-answer-view";

describe("exceedsInvited (T1.4)", () => {
  const yes = (partySize: number) => ({ status: "confirmed", partySize });
  it("compares a yes with the invited number, or with 10 when none was set", () => {
    expect(exceedsInvited(yes(3), { invited_party_size: 2, party_size: 1 })).toBe(true);
    expect(exceedsInvited(yes(2), { invited_party_size: 2, party_size: 1 })).toBe(false);
    expect(exceedsInvited(yes(10), { invited_party_size: null, party_size: 1 })).toBe(false);
    expect(exceedsInvited(yes(11), { invited_party_size: null, party_size: 1 })).toBe(true);
  });
  it("lets through what already stands on the guest, and any answer that is not a yes", () => {
    expect(exceedsInvited(yes(5), { invited_party_size: 2, party_size: 5 })).toBe(false);
    expect(exceedsInvited({ status: "declined", partySize: null }, { invited_party_size: 2, party_size: 1 })).toBe(false);
  });
});
