import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ImageLightbox } from "@/components/venue/dashboard/ImageLightbox";
import { MenuDetailModal } from "@/components/venue/dashboard/MenuDetailModal";
import { Modal } from "@/components/venue/dashboard/Modal";

const escape = () => fireEvent.keyDown(document, { key: "Escape" });
const photo = () => screen.queryByAltText("Фотографија");

function ModalWithPhoto({ onClose }: { onClose: () => void }) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <Modal title="Мени" onClose={onClose}>
      <button onClick={() => setZoomed(true)}>Зголеми</button>
      {zoomed ? <ImageLightbox src="/x.jpg" alt="Фотографија" onClose={() => setZoomed(false)} /> : null}
    </Modal>
  );
}

describe("Escape with an enlarged photo", () => {
  it("closes the photo first and the window under it only on the next press", () => {
    const onClose = vi.fn();
    render(<ModalWithPhoto onClose={onClose} />);
    for (let round = 0; round < 2; round++) {
      fireEvent.click(screen.getByText("Зголеми"));
      expect(photo()).toBeInTheDocument();
      escape();
      expect(photo()).not.toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    }
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does the same in the menu details window", () => {
    const onClose = vi.fn();
    const items = [{ id: "a", name: "Салата", category: "salad", photo_path: "v/x.jpg", photoUrl: "http://127.0.0.1/x.jpg" }];
    render(<MenuDetailModal title="Мени" items={items as never} onClose={onClose} />);
    fireEvent.click(document.querySelector("img")!);
    expect(screen.getAllByLabelText("Затвори")).toHaveLength(2);
    escape();
    expect(screen.getAllByLabelText("Затвори")).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes a photo that is open on its own", () => {
    const onClose = vi.fn();
    render(<ImageLightbox src="/x.jpg" alt="Фотографија" onClose={onClose} />);
    fireEvent.keyDown(document, { key: "a" });
    expect(onClose).not.toHaveBeenCalled();
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
