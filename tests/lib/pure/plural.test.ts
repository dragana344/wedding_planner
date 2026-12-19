import { describe, it, expect } from "vitest";
import { countOf, wordFor } from "@/lib/plural";
import { tableName } from "@/lib/seating/types";

describe("countOf", () => {
  it.each([
    [0, "0 гости"],
    [1, "1 гостин"],
    [2, "2 гости"],
    [11, "11 гости"],
    [21, "21 гостин"],
    [111, "111 гости"],
    [121, "121 гостин"],
  ])("%i", (n, text) => expect(countOf(n, "гостин", "гости")).toBe(text));

  it("gives the noun alone", () => {
    expect(wordFor(1, "отворена", "отворени")).toBe("отворена");
    expect(wordFor(5, "отворена", "отворени")).toBe("отворени");
  });
});

describe("tableName", () => {
  it("adds Маса only to a bare number (never Маса Маса 1)", () => {
    expect(tableName("1")).toBe("Маса 1");
    expect(tableName("Маса 1")).toBe("Маса 1");
    expect(tableName(" Роднини ")).toBe("Роднини");
    expect(tableName("")).toBe("");
  });
});
