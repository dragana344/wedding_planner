import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asTyped, DOT, oneLine } from "@/lib/dot";

const sources = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => `${dir}/${name}`);

describe("the dot between two facts", () => {
  it("stays on the line of the fact before it, so a wrapped line never starts with a dot", () => {
    expect(["Голема сала", "120 гости"].join(DOT)).toBe("Голема сала\u00a0· 120 гости");
  });

  it("is the one every screen joins its facts with", () => {
    const plain = ["app", "components"].flatMap(sources).filter((file) => readFileSync(file, "utf8").includes('.join(" · ")'));
    expect(plain).toEqual([]);
  });
});

describe("a fact that is read in one go", () => {
  it.each([
    ["18:00 – 01:00", "18:00\u00a0–\u2060\u00a001:00"],
    ["120 гости", "120\u00a0гости"],
  ])("%s never breaks in the middle", (text, whole) => {
    expect(oneLine(text)).toBe(whole);
  });
});

describe("a text as people type it", () => {
  it("has plain spaces and small letters, so a search finds what the screen shows", () => {
    expect(asTyped(`Капаро: ${oneLine("120.000 ден")}, ${oneLine("18:00 – 01:00")}`)).toBe("капаро: 120.000 ден, 18:00 – 01:00");
    expect(asTyped("  120.000   ден ")).toBe("120.000 ден");
  });
});
