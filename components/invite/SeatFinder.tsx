"use client";

import { useState } from "react";

export interface SeatView {
  table_label: string | null;
  seat_number: number | null;
  room_name: string | null;
}

/**
 * "МАСА 12 – СЕДИШТЕ 6": the table (a bare number gets "МАСА" in front; a
 * label such as "Маса 5" or "Роднини" is used as written), an en dash, the
 * seat. The room is not part of it: see seatRoom.
 */
export function seatText(seat: SeatView): string {
  const label = seat.table_label?.trim() ?? "";
  const table = label ? (/^\d+$/.test(label) ? `Маса ${label}` : label) : "";
  const place = seat.seat_number !== null ? `седиште ${seat.seat_number}` : "";
  return [table, place].filter(Boolean).join(" – ").toLocaleUpperCase("mk");
}

/** The room name for the small line under the seat, or null. */
export function seatRoom(seat: SeatView): string | null {
  return seat.room_name?.trim() || null;
}

/** The seat as a big line with the room under it in small type. */
export function SeatDisplay({ seat, color, mutedColor }: { seat: SeatView; color: string; mutedColor?: string }) {
  const room = seatRoom(seat);
  return (
    <>
      <span style={{ display: "block", fontSize: 22, letterSpacing: "0.08em", color }}>{seatText(seat)}</span>
      {room ? <span style={{ display: "block", fontSize: 14, marginTop: 4, color: mutedColor ?? color }}>{room}</span> : null}
    </>
  );
}

/** A16: on the shared link, a guest finds their table by name. */
export function SeatFinder({ slug, color, lineColor }: { slug: string; color: string; lineColor: string }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ seat: SeatView | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function find(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/invite/${slug}/seat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Не успеа пребарувањето. Обидете се повторно.");
        setResult(null);
        return;
      }
      setResult({ seat: data.seat ?? null });
    } catch {
      setError("Не успеа пребарувањето. Обидете се повторно.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={find} style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 340, margin: "0 auto" }}>
      <label htmlFor="seat-name" style={{ fontSize: 16, color }}>
        Вашето име (како на поканата)
      </label>
      <input
        id="seat-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        autoComplete="name"
        style={{ padding: "10px 12px", fontSize: 16, fontFamily: "inherit", borderRadius: 10, border: `1px solid ${lineColor}`, background: "#fff", color: "#222" }}
      />
      <button
        type="submit"
        disabled={busy}
        style={{ minHeight: 44, borderRadius: 10, border: `1px solid ${lineColor}`, background: "transparent", color, fontSize: 16, fontFamily: "inherit", cursor: "pointer" }}
      >
        Најди ја мојата маса
      </button>
      {result ? (
        <div role="status" style={{ margin: 0, fontSize: 18, color }}>
          {result.seat ? (
            <SeatDisplay seat={result.seat} color={color} />
          ) : (
            <p style={{ margin: 0 }}>Не најдовме маса за тоа име. Можеби распоредот уште не е готов; проверете како е напишано името или прашајте ги домаќините.</p>
          )}
        </div>
      ) : null}
      {error ? (
        <p role="alert" style={{ margin: 0, fontSize: 15, color }}>
          {error}
        </p>
      ) : null}
    </form>
  );
}
