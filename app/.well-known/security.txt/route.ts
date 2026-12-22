import { PLACEHOLDERS } from "@/lib/legal/facts";
import { siteUrl } from "@/lib/site";

// SEC-026: RFC 9116 disclosure contact at /.well-known/security.txt. It is the
// support address of the legal pages unless SECURITY_CONTACT_EMAIL names
// another one; Expires stays a year ahead.
export const dynamic = "force-dynamic";

export function GET() {
  const contact = process.env.SECURITY_CONTACT_EMAIL || PLACEHOLDERS.supportEmail;
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const body = [
    `Contact: mailto:${contact}`,
    `Expires: ${expires}`,
    "Preferred-Languages: mk, en",
    `Canonical: ${siteUrl("/.well-known/security.txt")}`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" } });
}
