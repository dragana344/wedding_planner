import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MapLinkHelp } from "@/components/couple/steps/MapLinkHelp";

const NAME = "Како да добиете линк од Google Maps";

describe("MapLinkHelp", () => {
  it("opens the how-to in a window with a title, the four steps and a close button", async () => {
    render(<MapLinkHelp />);
    await userEvent.click(screen.getByRole("button", { name: NAME }));
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    await userEvent.click(screen.getByRole("button", { name: "Затвори" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on Разбрав and on Escape, and the focus goes back to the (i) button", async () => {
    render(<MapLinkHelp />);
    const info = screen.getByRole("button", { name: NAME });
    await userEvent.click(info);
    await userEvent.click(screen.getByRole("button", { name: "Разбрав" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(info).toHaveFocus();
    await userEvent.click(info);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(info).toHaveFocus();
  });
});
