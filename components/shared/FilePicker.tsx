"use client";

import { useState, type InputHTMLAttributes } from "react";

/**
 * A file field with a Macedonian button. The browser writes its own
 * "Choose file / No file chosen" in the browser's language, so the real input
 * lies invisible over our button (panel.css .fpick): tap, keyboard and drop
 * reach it as usual.
 */
export function FilePicker({
  buttonLabel = "Избери датотека",
  showName = true,
  onChange,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  buttonLabel?: string;
  /** Off where the file is sent as soon as it is picked: nothing stays chosen. */
  showName?: boolean;
}) {
  const [names, setNames] = useState<string[]>([]);
  return (
    <span className="fpick">
      <span className="fpick-b">
        <input
          {...input}
          type="file"
          onChange={(e) => {
            // Read first: the caller may clear the field.
            setNames(Array.from(e.target.files ?? [], (f) => f.name));
            onChange?.(e);
          }}
        />
        <span className="btn btn-ghost" aria-hidden="true">
          {buttonLabel}
        </span>
      </span>
      {showName ? <span className="fpick-n">{names.length ? names.join(", ") : "Нема избрана датотека"}</span> : null}
    </span>
  );
}
