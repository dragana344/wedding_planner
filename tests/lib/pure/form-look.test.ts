import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRINT_DESIGNS } from "@/lib/media/print-designs";

const read = (path: string) => readFileSync(path, "utf8");

describe("shared look", () => {
  it("every dropdown gets one arrow of our own, and no page draws a second", () => {
    expect(read("app/globals.css")).toMatch(/select:not\(\[multiple\]\):not\(\[size\]\) \{[^}]*appearance: none !important;[^}]*background-repeat: no-repeat !important;/);
    expect(read("app/couple/couple-look.css")).not.toMatch(/select\.fld \{[^}]*background-image/);
    expect(read("components/vendor-partners/PartnerDirectory.tsx")).not.toContain("pv-field-caret");
  });

  it("the phone styles come after the desktop ones in the venue panel", () => {
    const layout = read("app/venue/layout.tsx");
    expect(layout.indexOf("./venue-ui.css")).toBeLessThan(layout.indexOf("./mobile-venue.css"));
  });

  it("no violet is left in the form styles or the palette", () => {
    for (const file of ["app/globals.css", "tailwind.config.ts"]) expect(read(file)).not.toMatch(/8b5cf6|7c3aed|c4b5fd|ede9fe/i);
  });

  it("a Macedonian heading on a QR card never uses the Latin-only handwriting", () => {
    for (const d of PRINT_DESIGNS) {
      if (d.heading && /[\u0400-\u04FF]/.test(d.heading.text)) expect(d.heading.font, d.id).not.toBe("script");
    }
  });

  it("a submit button's own text colour wins over the shared one (T2.4)", () => {
    const css = read("app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]*button[^{}]*\[type="submit"\][^{}]*)\{([^}]*)\}/g)];
    const coloured = rules.filter(([, , body]) => /(^|[;\s])color:/.test(body));
    expect(coloured.length).toBeGreaterThan(0);
    for (const [, selector] of coloured) expect(selector).toContain(":where(");
  });

  it("the themes' link colour leaves the start button readable when it leads to the guests", () => {
    const rule = read("components/couple/theme/event-theme.css").match(/a\[href\^="\/couple\/guests"\][^{]*\{/)![0];
    expect(rule).toContain(":not(.st-btn)");
  });
});
