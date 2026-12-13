import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { InvitationGreeting } from "@/components/invite/LazyInvitationGreeting";
import { AlbumQr } from "@/components/invite/AlbumQr";

// perf p1 fix 3: the greeting recorder and the qrcode library are not part of
// the invitation's first load; they load when the box / QR is shown.
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("invitation lazy parts", () => {
  it("static imports: RsvpForm does not import the greeting box, AlbumQr does not import qrcode", () => {
    expect(read("components/invite/RsvpForm.tsx")).not.toMatch(/from "\.\/InvitationGreeting"/);
    expect(read("components/invite/RsvpForm.tsx")).toMatch(/from "\.\/LazyInvitationGreeting"/);
    expect(read("components/invite/AlbumQr.tsx")).not.toMatch(/from "qrcode"/);
    expect(read("components/invite/AlbumQr.tsx")).toMatch(/import\("qrcode"\)/);
    expect(read("components/invite/FullInvitation.tsx")).not.toMatch(/from "\.\/InvitationGreeting"/);
    const lazy = read("components/invite/LazyInvitationGreeting.tsx");
    expect(lazy).not.toMatch(/^import \{[^}]*\} from "\.\/InvitationGreeting"/m);
    expect(lazy).toMatch(/import\("\.\/InvitationGreeting"\)/);
  });

  it("the greeting box holds its height while its chunk loads, then shows", async () => {
    const { container } = render(<InvitationGreeting slug="s" accentColor="#000" sender={{ ticket: "t" }} videoSeconds={30} alreadySent={false} />);
    const holder = container.firstElementChild as HTMLElement;
    expect(holder.getAttribute("aria-hidden")).toBe("true");
    expect(holder.style.minHeight).toBe("411px");
    expect(await screen.findByText(/Испратете честитка/)).toBeInTheDocument();
  });

  it("a text-only greeting (no video) reserves the shorter box", () => {
    const { container } = render(<InvitationGreeting slug="s" accentColor="#000" sender={{ ticket: "t" }} videoSeconds={0} alreadySent={false} />);
    expect((container.firstElementChild as HTMLElement).style.minHeight).toBe("307px");
  });

  it("the QR still draws, with the same empty 168px box until it does", async () => {
    render(<AlbumQr albumPath="/e/tok" color="#000" mutedColor="#000" lineColor="#000" cardBg="#fff" />);
    expect(document.querySelector('[aria-hidden]')).not.toBeNull();
    await waitFor(() => expect(screen.getByRole("img", { name: /QR-код/ })).toBeInTheDocument());
  });
});
