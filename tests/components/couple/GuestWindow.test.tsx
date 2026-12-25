import { useState } from "react";
import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { GuestWindow } from "@/components/couple/guests/GuestWindow";

// The window over the guest list: sending an invitation, a guest's details, sending to many.

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Отвори
      </button>
      {open ? (
        <GuestWindow title="Прати покана" sub="Ана Петровска" size="s" onClose={() => setOpen(false)}>
          <p>Содржина</p>
        </GuestWindow>
      ) : null}
    </>
  );
}

async function openWindow() {
  render(<Page />);
  await userEvent.click(screen.getByRole("button", { name: "Отвори" }));
  return screen.getByRole("dialog", { name: "Прати покана" });
}

describe("GuestWindow", () => {
  it("is a dialog named by its title and described by the line under it, with the close button in focus", async () => {
    const dialog = await openWindow();
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleDescription("Ана Петровска");
    expect(within(dialog).getByRole("button", { name: "Затвори" })).toHaveFocus();
  });

  it.each([
    ["the close button", async (dialog: HTMLElement) => userEvent.click(within(dialog).getByRole("button", { name: "Затвори" }))],
    ["Escape", async () => userEvent.keyboard("{Escape}")],
    ["a press beside it", async (dialog: HTMLElement) => userEvent.click(dialog.parentElement!)],
  ])("closes with %s and gives the focus back to the button that opened it", async (_name, close) => {
    await close(await openWindow());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отвори" })).toHaveFocus();
  });

  it("stays open while something in it is pressed", async () => {
    const dialog = await openWindow();
    await userEvent.click(within(dialog).getByText("Содржина"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
