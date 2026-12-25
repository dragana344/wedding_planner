import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MenuDetailModal } from "@/components/venue/dashboard/MenuDetailModal";

const dish = (id: string, name: string) => ({ id, name, course: "main", photo_path: null });

describe("MenuDetailModal", () => {
  it("has a name of its own beside the close button, like every other window", () => {
    const onClose = vi.fn();
    render(<MenuDetailModal title="Класично свадбено мени" items={[dish("d1", "Телешко печено")]} onClose={onClose} />);
    expect(screen.getByRole("heading", { name: "Мени" })).toBeInTheDocument();
    // The menu's own name stays on its card.
    expect(screen.getByText("Класично свадбено мени")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Затвори" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says that there are several", () => {
    const groups = [
      { id: "m1", title: "Класично свадбено мени", items: [dish("d1", "Телешко печено")] },
      { id: "m2", title: "Посно мени", items: [dish("d2", "Полнети пиперки")] },
    ];
    render(<MenuDetailModal title="Класично свадбено мени, Посно мени" groups={groups} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "Менија" })).toBeInTheDocument();
    expect(screen.getByText("Посно мени")).toBeInTheDocument();
  });
});
