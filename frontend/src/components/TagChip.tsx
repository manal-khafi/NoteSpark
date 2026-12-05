import { t as tr } from "../i18n";
import type { TagColor } from "../types/tagTypes";
import "../tags.css";

// One personal tag as a chip: a colored dot plus the tag's name as text, so the color is never
// the only signal. With onRemove it gets an x button ("Remove {name} tag"). See backend/TAGS.md.
//
//   <TagChip tag={tag} />
//   <TagChip tag={tag} onRemove={() => remove(tag)} />
export default function TagChip({
  tag,
  onRemove,
  disabled = false,
  className = "",
}: {
  tag: { name: string; color: TagColor };
  onRemove?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className={`tag-chip tag-tone-${tag.color} ${className}`}>
      <span className="tag-chip-dot" aria-hidden="true" />
      <span className="tag-chip-name" dir="auto">
        {tag.name}
      </span>
      {onRemove && (
        <button
          type="button"
          className="tag-chip-remove"
          aria-label={tr("Remove {p0} tag", { p0: tag.name })}
          disabled={disabled}
          onClick={onRemove}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
    </span>
  );
}
