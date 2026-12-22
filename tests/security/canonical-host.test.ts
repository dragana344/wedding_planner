// @vitest-environment node
import { getRedirectUrl, unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { PLACEHOLDERS } from "@/lib/legal/facts";
import { nextConfig } from "@/next.config.mjs";

const open = (url: string) => unstable_getResponseFromNextConfig({ url, nextConfig });

describe("one address for the site (INFRA-002)", () => {
  it.each(["/", "/signup", "/en/privacy?from=mail", "/invite/abc?x=1&y=2"])("sends www%s to the same page on the main domain, for good", async (path) => {
    const res = await open(`https://www.${PLACEHOLDERS.domain}${path}`);
    expect(res.status).toBe(308);
    expect(getRedirectUrl(res)).toBe(`https://${PLACEHOLDERS.domain}${path}`);
  });

  it.each([
    `https://${PLACEHOLDERS.domain}/signup`,
    `https://admin.${PLACEHOLDERS.domain}/admin`,
    "https://wedding-planner-abc.vercel.app/",
    "http://localhost:3000/",
  ])("leaves %s where it is", async (url) => {
    expect(getRedirectUrl(await open(url))).toBeNull();
  });
});
