// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { expect, test } from "vitest";
import { Wordmark } from "@/components/marketing/BrandLogo";

// Safari stretches every part of an SVG text to textLength on its own, where
// Chrome stretches the whole line once. With the red @ as a part of its own,
// the letters under the logo lay over each other on every iPhone.

test("every letter of the line under the logo has its own place", () => {
  const { container } = render(<Wordmark id="t" />);
  const letters = [...container.querySelectorAll("text tspan")];
  expect(letters.map((l) => l.textContent).join("")).toBe("where@reyou?");

  const places = letters.map((l) => Number(l.getAttribute("x")));
  places.slice(1).forEach((x, i) => expect(x - places[i]).toBeGreaterThan(40));
});

test("no drawing stretches its text", () => {
  const files = ["app", "components"].flatMap((dir) =>
    readdirSync(join(process.cwd(), dir), { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => join(dir, f)),
  );
  expect(files.length).toBeGreaterThan(200);
  expect(files.filter((f) => /textLength=/.test(readFileSync(join(process.cwd(), f), "utf8")))).toEqual([]);
});
