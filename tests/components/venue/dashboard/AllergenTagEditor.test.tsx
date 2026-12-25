import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AllergenTagEditor } from "@/components/venue/dashboard/AllergenTagEditor";

describe("AllergenTagEditor", () => {
  it("adds what is written with Enter or with the button beside the field", () => {
    const onChange = vi.fn();
    render(<AllergenTagEditor tags={["глутен"]} onChange={onChange} />);
    const field = screen.getByLabelText("Нов алерген");

    fireEvent.change(field, { target: { value: "сусам" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith(["глутен", "сусам"]);

    fireEvent.change(field, { target: { value: "соја" } });
    fireEvent.click(screen.getByRole("button", { name: "Додади" }));
    expect(onChange).toHaveBeenLastCalledWith(["глутен", "соја"]);
  });
});
