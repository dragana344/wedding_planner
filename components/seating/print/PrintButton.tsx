"use client";

export function PrintButton({ label = "Печати" }: { label?: string }) {
  return (
    <button type="button" className="btn btn-gold" onClick={() => window.print()}>
      {label}
    </button>
  );
}
