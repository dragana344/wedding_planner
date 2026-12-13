import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { guestGroupAttendanceBody } from "@/lib/api/schemas";
import { normalizeGroupName, setGroupAttendance } from "@/lib/couple/guests";

// 0229: one answer for a whole group ("Семејство Петровски": all day / only the
// restaurant). Like a single guest's attendance edit it moves no menu numbers,
// so no numbers-change mark is raised.
export const PATCH = withCoupleEvent(
  async ({ eventId, body }) => {
    const group = normalizeGroupName(body.group);
    // Normalising can only empty a name that is all whitespace, which the schema already refuses.
    if (!group) return NextResponse.json({ error: "Внесете група." }, { status: 400 });
    return NextResponse.json({ count: await setGroupAttendance(eventId, group, body.attendance) });
  },
  { body: guestGroupAttendanceBody, fallbackError: "Не успеа ажурирањето на групата." },
);
