import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

// Chrome has no Macedonian language data. Asked for "mk-MK" it answers in the
// language it is set to: "24 December 2026" in a Macedonian sentence (seen on
// the live site, 2026-12-24) and "375,000" for 375.000. Node does have it, so
// no other test can notice. Code for the browser prints dates with
// lib/date.ts and amounts with lib/money.ts.

const SERVER_ONLY = ["components/legal/LegalPage.tsx"];

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const forTheBrowser = [
  ...files("components").filter((f) => !SERVER_ONLY.includes(f)),
  ...files("app").filter((f) => fs.readFileSync(f, "utf8").startsWith('"use client"')),
];

describe("what the browser prints", () => {
  it("never asks the browser itself for Macedonian", () => {
    expect(forTheBrowser.length).toBeGreaterThan(200);
    expect(forTheBrowser.filter((f) => /"mk-MK"|formatSkopjeDateTime/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
});
