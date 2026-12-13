import { describe, it, expect } from "vitest";
import { ADD_STATUS_OPTIONS, GROUP_LABEL, MANUAL_GUEST_BADGE, SIDE_LABELS } from "@/lib/couple/guest-labels";

describe("guest labels (pack D)", () => {
  it("names the shared side and the group / family field", () => {
    expect(SIDE_LABELS.shared).toBe("Заедничка");
    expect(GROUP_LABEL).toBe("Група / семејство");
  });
  it("the add form's statuses map onto the existing answers, with pending the default 'not yet known'", () => {
    expect(ADD_STATUS_OPTIONS).toEqual([
      { value: "confirmed", label: "Потврдено присуство" },
      { value: "declined", label: "Нема да присуствува" },
      { value: "pending", label: "Сè уште не е потврдено" },
    ]);
  });
  it("names the manual badge", () => {
    expect(MANUAL_GUEST_BADGE).toBe("РАЧНО ДОДАДЕН ГОСТ");
  });
});
