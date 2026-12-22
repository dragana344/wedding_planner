// What search engines and screen readers are told about the public pages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import type { Metadata } from "next";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import EnglishLayout from "@/app/en/layout";
import { metadata as home } from "@/app/page";
import { metadata as sample } from "@/app/primer-pokana/page";
import { metadata as login } from "@/app/login/layout";
import { metadata as signup } from "@/app/signup/page";
import { metadata as privacy } from "@/app/privacy/page";
import { metadata as terms } from "@/app/terms/page";
import { metadata as dpa } from "@/app/dpa/page";
import { metadata as privacyEn } from "@/app/en/privacy/page";
import { metadata as termsEn } from "@/app/en/terms/page";
import { metadata as dpaEn } from "@/app/en/dpa/page";

vi.mock("server-only", () => ({}));
vi.mock("next/font/google", () => {
  const font = () => ({ className: "", variable: "", style: { fontFamily: "serif" } });
  return {
    Montserrat: font, Nunito: font, Great_Vibes: font, Cormorant_Garamond: font, Marck_Script: font, Playfair_Display: font,
    EB_Garamond: font, Manrope: font, Amatic_SC: font, Caveat: font,
  };
});

const PAGES: Record<string, Metadata> = {
  "https://kadesi.mk": home,
  "https://kadesi.mk/primer-pokana": sample,
  "https://kadesi.mk/login": login,
  "https://kadesi.mk/signup": signup,
  "https://kadesi.mk/privacy": privacy,
  "https://kadesi.mk/terms": terms,
  "https://kadesi.mk/dpa": dpa,
  "https://kadesi.mk/en/privacy": privacyEn,
  "https://kadesi.mk/en/terms": termsEn,
  "https://kadesi.mk/en/dpa": dpaEn,
};

describe("the public pages for search engines", () => {
  it("lists every one in the sitemap, and nothing else", () => {
    expect(sitemap().map((entry) => entry.url).sort()).toEqual(Object.keys(PAGES).sort());
  });

  it.each(Object.entries(PAGES))("%s names itself as the main address", (url, metadata) => {
    expect(metadata.alternates?.canonical).toBe(url);
  });

  it("is found through robots.txt, which keeps the panels and the guests' links out", () => {
    const { sitemap: address, rules } = robots();
    expect(address).toBe("https://kadesi.mk/sitemap.xml");
    const { disallow } = rules as { disallow: string[] };
    for (const url of Object.keys(PAGES)) {
      const path = new URL(url).pathname;
      expect(disallow.filter((blocked) => path.startsWith(blocked)), path).toEqual([]);
    }
    expect(disallow).toEqual(expect.arrayContaining(["/venue", "/couple", "/invite", "/e/", "/admin", "/api"]));
  });
});

describe("the English legal pages", () => {
  afterEach(() => void (document.documentElement.lang = ""));

  it("make the document English while they are open, and Macedonian again after", () => {
    document.documentElement.lang = "mk";
    const { unmount } = render(<EnglishLayout>text</EnglishLayout>);
    expect(document.documentElement.lang).toBe("en");
    unmount();
    expect(document.documentElement.lang).toBe("mk");
  });
});

describe("the landing page's copy in the cache", () => {
  /** The shortest time any cached read asked for while the page was made (what Next.js keeps the page for). */
  async function lifeOf(reads: { pricing: () => Promise<unknown>; partners: () => Promise<unknown> }) {
    vi.resetModules();
    const lives: number[] = [];
    vi.doMock("next/cache", () => ({
      unstable_cache: (read: () => Promise<unknown>, _key: string[], { revalidate }: { revalidate: number }) => async () => {
        lives.push(revalidate);
        return read();
      },
    }));
    const table = (name: string) => {
      const answer = name === "pricing_cards" ? reads.pricing : reads.partners;
      const query: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => answer().then(ok, fail) };
      for (const step of ["select", "eq", "order", "abortSignal", "limit", "range"]) query[step] = () => query;
      return query;
    };
    vi.doMock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => ({ from: table }) }));
    const page = await import("@/app/page");
    await page.default();
    return Math.min(page.revalidate, ...lives);
  }
  const rows = async () => ({ data: [], error: null });
  const refused = async () => ({ data: null, error: { message: "Invalid API key" } });

  afterEach(() => {
    vi.doUnmock("next/cache");
    vi.doUnmock("@/lib/supabase/service-role");
    vi.restoreAllMocks();
  });

  it("is kept for five minutes", async () => {
    expect(await lifeOf({ pricing: rows, partners: rows })).toBe(300);
  });

  it("is kept for a second when it was made without the database, so the next visit gets the real prices and partners", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lifeOf({ pricing: refused, partners: rows })).toBe(1);
    expect(await lifeOf({ pricing: rows, partners: refused })).toBe(1);
  });
});
