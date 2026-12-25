import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRINT_DESIGNS } from "@/lib/media/print-designs";

const read = (path: string) => readFileSync(path, "utf8");

describe("shared look", () => {
  it("every dropdown gets one arrow of our own, and no page draws a second", () => {
    expect(read("app/globals.css")).toMatch(/select:not\(\[multiple\]\):not\(\[size\]\) \{[^}]*appearance: none !important;[^}]*background-repeat: no-repeat !important;/);
    expect(read("app/couple/couple-look.css")).not.toMatch(/select\.fld \{[^}]*background-image/);
    expect(read("components/vendor-partners/PartnerDirectory.tsx")).not.toContain("pv-field-caret");
  });

  // Safari puts space above and below the date and each of its parts: a date field
  // stood 4px taller than the fields beside it, and its label higher than theirs.
  it("a date field is as tall as the fields beside it, in Safari too", () => {
    const css = read("app/globals.css");
    for (const part of ["", "-fields-wrapper", "-day-field", "-month-field", "-year-field"]) {
      expect(css, part).toMatch(new RegExp(`::-webkit-datetime-edit${part}(,[^{}]*)?\\s*\\{\\s*padding-block: 0;`));
    }
    expect(css).toMatch(/::-webkit-date-and-time-value \{\s*min-height: 1lh;\s*text-align: inherit;/);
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

  it("the couple's panel has one main button: „Зачувај“ on a form and „Додај задача“ look the same", () => {
    const face = /background: linear-gradient\(180deg, var\(--gold-hi\), var\(--gold-lo\)\);[^}]*color: var\(--on-gold\);/;
    const gold = read("app/venue/panel.css").match(/\.vp \.btn-gold \{([^}]*)\}/)![1];
    const couple = read("app/couple/couple-look.css").match(/\.vp\.app \.cs-page :is\(\.cs-btn-primary, \.st-btn-next\) \{([^}]*)\}/);
    expect(gold).toMatch(face);
    expect(couple?.[1] ?? "").toMatch(face);
  });

  it("a field's hint is short enough for a phone", () => {
    const files = (readdirSync("components", { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
    const long = files.flatMap((f) => [...read(`components/${f}`).matchAll(/<input\b[^<]*?\splaceholder="([^"]{35,})"/g)].map((m) => `${f}: ${m[1]}`));
    expect(long).toEqual([]);
  });

  it("an amount is written by lib/money alone, so the unit never falls to the next line without its number", () => {
    const code = ["app", "components", "lib/venue", "lib/couple", "lib/admin"].flatMap((dir) =>
      (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `${dir}/${f}`),
    );
    expect(code.filter((f) => /\}\s?ден(?![а-ш])/.test(read(f)))).toEqual([]);
  });

  it("every button of the panels has a fill or an outline: a bare one is only loose text", () => {
    const dirs = ["admin", "couple", "seating", "shared", "support", "venue"];
    const files = dirs.flatMap((d) => (readdirSync(`components/${d}`, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => `components/${d}/${f}`));
    const bare = files.flatMap((f) =>
      [...read(f).matchAll(/className="([^"]*)"/g)]
        .map((m) => m[1].split(/\s+/))
        .filter((c) => c.includes("btn") && !c.some((x) => ["btn-gold", "btn-ghost", "btn-dark"].includes(x)))
        .map((c) => `${f}: ${c.join(" ")}`),
    );
    expect(bare).toEqual([]);
  });

  it("an outlined button keeps its padding: its text never stands on its own border", () => {
    const files = (readdirSync("components", { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
    const cut = files.flatMap((f) => [...read(`components/${f}`).matchAll(/className="btn btn-ghost"\s+style=\{\{[^}]*padding(?:Left|Right)?: 0/g)].map(() => f));
    expect(cut).toEqual([]);
  });

  it("the themes' link colour leaves the start button readable when it leads to the guests", () => {
    const rule = read("components/couple/theme/event-theme.css").match(/a\[href\^="\/couple\/guests"\][^{]*\{/)![0];
    expect(rule).toContain(":not(.st-btn)");
  });
});
