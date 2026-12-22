// @vitest-environment node
import { describe, it, expect, afterEach } from "vitest";
import { GET } from "@/app/.well-known/security.txt/route";
import { PLACEHOLDERS } from "@/lib/legal/facts";

afterEach(() => {
  delete process.env.SECURITY_CONTACT_EMAIL;
});

describe("security.txt (SEC-026)", () => {
  it("publishes the contact, a future expiry and the canonical URL", async () => {
    process.env.SECURITY_CONTACT_EMAIL = "security@example.mk";
    const res = GET();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Contact: mailto:security@example.mk");
    expect(text).toContain(`Canonical: https://${PLACEHOLDERS.domain}/.well-known/security.txt\n`);
    const expires = new Date(text.match(/Expires: (.+)/)![1]);
    expect(expires.getTime()).toBeGreaterThan(Date.now() + 300 * 24 * 60 * 60 * 1000);
  });

  it.each([undefined, ""])("gives the support address of the legal pages while no other contact is set (%j)", async (unset) => {
    if (unset !== undefined) process.env.SECURITY_CONTACT_EMAIL = unset;
    const res = GET();
    expect(res.status).toBe(200);
    expect((await res.text()).split("\n")[0]).toBe(`Contact: mailto:${PLACEHOLDERS.supportEmail}`);
  });
});
