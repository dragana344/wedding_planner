// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// T0.1: withCoupleEvent refuses the couple's seating writes (mini-event,
// self-editing off) for every route that declares `feature: "seating"`. A new
// route under app/api/couple/seating that forgets it would be open again.
const ROOT = path.resolve(__dirname, "../../../app/api/couple/seating");
const routes = (readdirSync(ROOT, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts"));

describe("couple seating routes", () => {
  it("finds the routes", () => expect(routes.length).toBeGreaterThan(8));

  it.each(routes)("%s gates every exported method", (file) => {
    const source = readFileSync(path.join(ROOT, file), "utf8");
    const methods = source.match(/export const (GET|POST|PUT|PATCH|DELETE) = withCoupleEvent\(/g) ?? [];
    const anyMethod = source.match(/export (const|async function|function) (GET|POST|PUT|PATCH|DELETE)\b/g) ?? [];
    expect(methods.length).toBe(anyMethod.length);
    expect((source.match(/feature: "seating"/g) ?? []).length).toBe(methods.length);
  });
});
