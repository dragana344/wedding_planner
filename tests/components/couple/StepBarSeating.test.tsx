import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { StepBar } from "@/components/couple/steps/StepBar";
import { buildStepFlow } from "@/lib/couple/step-flow";

vi.mock("next/navigation", () => ({ usePathname: () => "/couple/seating/r1" }));

const flow = buildStepFlow({ rooms: [{ id: "r1" }], isWedding: true, lockedFeatures: [] });

// Step 3 (seating) gets the same bar as the other steps; the plan itself is not touched.
describe("StepBar on the seating step", () => {
  it("shows Чекор 3 од 9 with ВРАТИ НАЗАД to the invitation and ПОНАТАМУ to the reminder", () => {
    render(<StepBar n={3} flow={flow} />);
    expect(screen.getByText("Чекор 3 од 9")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /ВРАТИ НАЗАД/ })).toHaveAttribute("href", "/couple/invitation");
    expect(screen.getByRole("link", { name: /ПОНАТАМУ/ })).toHaveAttribute("href", "/couple/guests#reminder");
  });

  it("never disables ПОНАТАМУ here (only step 1 with an empty agenda waits)", () => {
    render(<StepBar n={3} flow={flow} />);
    expect(screen.queryByRole("button", { name: /ПОНАТАМУ/ })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
