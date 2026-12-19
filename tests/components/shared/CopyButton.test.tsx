import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CopyButton } from "@/components/shared/CopyButton";

function clipboard(writeText: () => Promise<void>) {
  const fn = vi.fn(writeText);
  Object.defineProperty(navigator, "clipboard", { value: { writeText: fn }, configurable: true });
  return fn;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("CopyButton", () => {
  it("copies the text and says so", async () => {
    const write = clipboard(async () => {});
    render(<CopyButton text="+38970123456" label="Копирај број" />);
    fireEvent.click(screen.getByRole("button", { name: "Копирај број" }));
    expect(await screen.findByText("Копирано!")).toBeInTheDocument();
    expect(write).toHaveBeenCalledWith("+38970123456");
  });

  it("says when the browser refused, never „Копирано“", async () => {
    clipboard(async () => {
      throw new Error("denied");
    });
    render(<CopyButton text="x" label="Копирај" />);
    fireEvent.click(screen.getByRole("button", { name: "Копирај" }));
    expect(await screen.findByText("Не успеа копирањето")).toBeInTheDocument();
    expect(screen.queryByText("Копирано!")).toBeNull();
  });
});
