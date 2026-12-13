import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// PERF p2: Geist Sans/Mono were declared in the root layout, so their files
// were preloaded on every route although no stylesheet or component reads
// --font-geist-*. Keep them out of the layout unless something uses them.
const root = path.resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".next", ".git", "fonts"].includes(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(tsx?|css|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

describe("root layout fonts", () => {
  it("does not declare Geist (nothing reads --font-geist-*)", () => {
    const layout = readFileSync(path.join(root, "app/layout.tsx"), "utf8");
    expect(layout).not.toMatch(/geist/i);
    expect(layout).not.toContain("next/font/local");
  });

  it("no app, component, lib or css file reads --font-geist-*", () => {
    const hits = ["app", "components", "lib"].flatMap((d) => walk(path.join(root, d))).filter((f) => /font-geist/.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
