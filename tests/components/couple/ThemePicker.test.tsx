// tests/components/couple/ThemePicker.test.tsx
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";
import { ThemePicker } from "@/components/couple/theme/ThemePicker";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function mount(props: { eventType?: string; savedThemeId?: string | null } = {}, readOnly = false) {
  return render(
    <ReadOnlyProvider value={readOnly}>
      <div className="cs-themed" style={{ ["--ct-card" as string]: "#fffdf8" }}>
        <ThemePicker eventType={props.eventType ?? "wedding"} savedThemeId={props.savedThemeId ?? null} />
      </div>
    </ReadOnlyProvider>,
  );
}
const root = (container: HTMLElement) => container.querySelector<HTMLElement>(".cs-themed")!;

describe("ThemePicker", () => {
  beforeEach(() => {
    refresh.mockClear();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });

  it("marks the standard of the event's type as chosen and says so", () => {
    mount({ eventType: "birthday" });
    expect(screen.getByRole("radio", { name: /Нежна роза/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /Слонова коска/ })).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByText("стандардна")).toHaveLength(1);
  });

  it("previews a pick on the panel's root at once, and Откажи puts the saved colour back", () => {
    const { container } = mount();
    fireEvent.click(screen.getByRole("radio", { name: /Шумско зелена/ }));
    expect(root(container).style.getPropertyValue("--ct-card")).toBe("#fbfefd");
    expect(screen.getByTestId("theme-preview")).toHaveAttribute("data-preview-theme", "forest");
    expect(screen.getByRole("button", { name: "Зачувај боја" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Откажи" }));
    expect(root(container).style.getPropertyValue("--ct-card")).toBe("#fffdf8");
    expect(screen.getByRole("radio", { name: /Слонова коска/ })).toHaveAttribute("aria-checked", "true");
  });

  it("puts the saved colour back when the page is left without saving", () => {
    const { container, rerender } = mount();
    fireEvent.click(screen.getByRole("radio", { name: /Бордо/ }));
    const panel = root(container);
    expect(panel.dataset.csRecolor).toBe("true");
    rerender(
      <ReadOnlyProvider value={false}>
        <div className="cs-themed" style={{ ["--ct-card" as string]: "#fffdf8" }} />
      </ReadOnlyProvider>,
    );
    expect(panel.style.getPropertyValue("--ct-card")).toBe("#fffdf8");
    expect(panel.dataset.csRecolor).toBeUndefined();
  });

  it("is one tab stop and the arrows pick", () => {
    mount();
    const first = screen.getByRole("radio", { name: /Слонова коска/ });
    expect(first).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: /Нежна роза/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /Нежна роза/ })).toHaveFocus();
  });

  it("saves the pick, and the standard as null", async () => {
    mount({ savedThemeId: "sage" });
    fireEvent.click(screen.getByRole("radio", { name: /Бордо/ }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај боја" }));
    await waitFor(() => expect(screen.getByText("Бојата е зачувана.")).toBeInTheDocument());
    expect(JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)).toEqual({ theme_id: "burgundy" });
    expect(refresh).toHaveBeenCalled();
  });

  it("sends null when the type's standard is picked back", async () => {
    mount({ savedThemeId: "sage" });
    fireEvent.click(screen.getByRole("radio", { name: /Слонова коска/ }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај боја" }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)).toEqual({ theme_id: null });
  });

  it("lets a pick that equals the type's standard be cleared", async () => {
    mount({ eventType: "wedding", savedThemeId: "ivory-gold" });
    const save = screen.getByRole("button", { name: "Зачувај боја" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)).toEqual({ theme_id: null });
  });

  it("shows the server's message when saving fails, and leaves the pick", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({ error: "Само за читање." }) }));
    mount();
    fireEvent.click(screen.getByRole("radio", { name: /Јаглен/ }));
    fireEvent.click(screen.getByRole("button", { name: "Зачувај боја" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Само за читање.");
    expect(screen.getByRole("radio", { name: /Јаглен/ })).toHaveAttribute("aria-checked", "true");
  });

  it("cannot be changed in the memories period", () => {
    mount({}, true);
    expect(screen.getByRole("radio", { name: /Јаглен/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Зачувај боја" })).toBeDisabled();
  });
});
