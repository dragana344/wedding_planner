import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

// A password field that does not say what it wants gets the saved sign-in
// password from the browser. On the live site (2026-12-24) Chrome had put it
// in "Нова лозинка" and in the code that locks the floor plan: one press on
// Зачувај, and the code every waiter knows is the venue's password.

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx$/.test(e.name) ? [p] : [];
  });
}

const fields = [...files("components"), ...files("app")].flatMap((f) =>
  [...fs.readFileSync(f, "utf8").matchAll(/<input\b(?:=>|[^>])*>/g)].map(([tag]) => ({ f, tag })).filter(({ tag }) => tag.includes('type="password"')),
);

describe("password fields", () => {
  it("each one tells the browser whether it wants the saved password", () => {
    expect(fields.length).toBeGreaterThan(15);
    expect(fields.filter(({ tag }) => !/autoComplete="(current-password|new-password|off)"/.test(tag)).map(({ f }) => f)).toEqual([]);
  });
});
