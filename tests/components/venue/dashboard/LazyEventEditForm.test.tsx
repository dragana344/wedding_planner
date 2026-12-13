import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// PERF p2: the two list pages must not pull the (large) event form into their
// first-load JS; it loads when its modal opens (or earlier, when idle).
const dash = path.resolve(__dirname, "../../../../components/venue/dashboard");
const read = (f: string) => readFileSync(path.join(dash, f), "utf8");

describe("event form is loaded lazily by the list pages", () => {
  for (const f of ["EventsClient.tsx", "ClientsClient.tsx"]) {
    it(`${f} has no static import of EventEditForm`, () => {
      const src = read(f);
      expect(src).not.toMatch(/from\s+["']\.\/EventEditForm["']/);
      expect(src).toContain("LazyEventEditForm");
    });
  }

  it("the loader uses a dynamic import of EventEditForm and shows the existing loading line", () => {
    const src = read("lazyEventEditForm.tsx");
    expect(src).toMatch(/import\(\s*["']\.\/EventEditForm["']\s*\)/);
    expect(src).not.toMatch(/^import .*from\s+["']\.\/EventEditForm["']/m);
    expect(src).toContain("Се вчитува...");
  });
});
