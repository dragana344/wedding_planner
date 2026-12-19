import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FilePicker } from "@/components/shared/FilePicker";

const pick = (input: HTMLElement, ...names: string[]) =>
  fireEvent.change(input, { target: { files: names.map((n) => new File(["x"], n)) } });

describe("FilePicker", () => {
  it("has Macedonian text and shows the chosen files", () => {
    const onChange = vi.fn();
    render(<FilePicker aria-label="Прилози" buttonLabel="Избери датотеки" multiple onChange={onChange} />);
    expect(screen.getByText("Избери датотеки")).toBeInTheDocument();
    expect(screen.getByText("Нема избрана датотека")).toBeInTheDocument();
    pick(screen.getByLabelText("Прилози"), "a.pdf", "b.png");
    expect(screen.getByText("a.pdf, b.png")).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it("keeps no name where the file is sent at once", () => {
    render(<FilePicker aria-label="Лого" showName={false} />);
    pick(screen.getByLabelText("Лого"), "logo.png");
    expect(screen.queryByText("logo.png")).toBeNull();
    expect(screen.queryByText("Нема избрана датотека")).toBeNull();
  });
});
