"use client";

/** Which guests to print. Choosing one reloads the list, so there is no button to press after it. */
export function PrintFilter({ options, value }: { options: { value: string; label: string }[]; value: string }) {
  return (
    <form method="get" className="gl-print-filter">
      <select className="fld" name="filter" defaultValue={value} aria-label="Кои гости да се испечатат" onChange={(e) => e.currentTarget.form?.requestSubmit()}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </form>
  );
}
