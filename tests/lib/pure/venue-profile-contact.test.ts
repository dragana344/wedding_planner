import { describe, it, expect } from "vitest";
import { isVenueEmail, isVenueWebsite, venueProfileError, VENUE_EMAIL_ERROR, VENUE_PHONE_ERROR, VENUE_WEBSITE_ERROR } from "@/lib/venue/venue-profile";

describe("venue contact e-mail and website (0215)", () => {
  it("accepts a normal e-mail and refuses the malformed ones", () => {
    expect(isVenueEmail("info@primer.mk")).toBe(true);
    for (const bad of ["", "nema-at", "a@b", "a b@primer.mk", "a?subject=x@b.mk", "a&b@primer.mk", "@primer.mk", `${"x".repeat(250)}@primer.mk`]) expect(isVenueEmail(bad), bad).toBe(false);
  });

  it("accepts only an https address with a real host", () => {
    for (const ok of ["https://primer.mk", "https://www.primer.mk/kontakt?a=1"]) expect(isVenueWebsite(ok), ok).toBe(true);
    for (const bad of ["http://primer.mk", "primer.mk", "javascript:alert(1)", "https://", "https://nodot", "https://a b.mk", "https://.mk", "https://2130706433", "https://primer%2Emk", "https://primer。mk", "https:primer.mk", "https:/primer.mk", "https:///primer.mk", `https://primer.mk/${"x".repeat(300)}`]) {
      expect(isVenueWebsite(bad), bad).toBe(false);
    }
  });

  it("reports the first problem, and nothing for empty fields", () => {
    expect(venueProfileError({ phone: "", contactEmail: "  ", website: null })).toBeNull();
    expect(venueProfileError({})).toBeNull();
    expect(venueProfileError({ phone: "abc" })).toBe(VENUE_PHONE_ERROR);
    expect(venueProfileError({ contactEmail: "x" })).toBe(VENUE_EMAIL_ERROR);
    expect(venueProfileError({ website: "http://x.mk" })).toBe(VENUE_WEBSITE_ERROR);
    expect(venueProfileError({ phone: "+389 70 111 222", contactEmail: "a@b.mk", website: "https://b.mk" })).toBeNull();
  });
});
