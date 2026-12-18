// The platform admin dashboard lives on its own subdomain (spec §3.1):
// admin.<domain> in production, admin.localhost:<port> locally.
export function isAdminHost(host: string | null | undefined): boolean {
  if (!host) return false;
  return /^admin\.[^.]/i.test(host.trim());
}

/** The admin dashboard's address, seen from a page of the main site. */
export function adminUrlFrom(location: { protocol: string; host: string }): string {
  if (isAdminHost(location.host)) return "/admin";
  const host = location.host.replace(/^www\./i, "").replace(/^127\.0\.0\.1(?=:|$)/, "localhost");
  return `${location.protocol}//admin.${host}/`;
}
