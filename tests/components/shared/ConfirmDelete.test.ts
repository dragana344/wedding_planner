import { describe, it, expect, vi, afterEach } from "vitest";
import { confirmDelete } from "@/components/shared/ConfirmDelete";

// Group D decision 2: one wording for every delete on the couple's lists.

describe("confirmDelete", () => {
  afterEach(() => vi.restoreAllMocks());

  it("asks with the item's title and returns the person's choice", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(confirmDelete("Прв танц")).toBe(true);
    expect(confirmDelete("  Прв танц  ")).toBe(false);
    expect(confirm).toHaveBeenNthCalledWith(1, "Да се избрише „Прв танц“?");
    expect(confirm).toHaveBeenNthCalledWith(2, "Да се избрише „Прв танц“?");
  });

  it("names the thing itself when it has no title", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    confirmDelete(null, "белешката");
    confirmDelete("   ", "ставката");
    expect(confirm).toHaveBeenNthCalledWith(1, "Да се избрише белешката?");
    expect(confirm).toHaveBeenNthCalledWith(2, "Да се избрише ставката?");
  });
});
