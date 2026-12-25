import { Icon } from "@/components/venue/shell/Icon";

/** One box with the arrows, the shown date and "Денес": the same on Календар and Резервации. */
export function DateNav({
  label,
  prevLabel,
  nextLabel,
  onPrev,
  onNext,
  onToday,
}: {
  label: React.ReactNode;
  prevLabel: string;
  nextLabel: string;
  onPrev: () => void;
  onNext: () => void;
  onToday: () => void;
}) {
  return (
    <div className="dnav" role="group" aria-label="Датум">
      <button type="button" className="dnav-a" aria-label={prevLabel} onClick={onPrev}>
        <Icon name="left" size="sm" />
      </button>
      <span className="dnav-l" aria-live="polite">
        {label}
      </span>
      <button type="button" className="dnav-a" aria-label={nextLabel} onClick={onNext}>
        <Icon name="right" size="sm" />
      </button>
      <button type="button" className="dnav-t" onClick={onToday}>
        Денес
      </button>
    </div>
  );
}
