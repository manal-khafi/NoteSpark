import { useEffect, useRef, useState } from "react";
import { Icon } from "../App";
import { localNumber, t as tr } from "../i18n";
import { NOTE_ITEM_MAX } from "../types/noteTypes";

// An editable, ordered list of bullets or takeaways. Each row keeps a local key (and the
// server id once saved), so ids survive edits and moves. Reorder with the arrow buttons or
// Alt + Up / Down in a row; Delete with the x. Text is plain text in a textarea.

export type DraftItem = { key: string; id?: number; content: string };

let counter = 0;
export const newItemKey = () => `new-${Date.now()}-${(counter += 1)}`;

export default function ItemList({
  kind,
  items,
  onChange,
  max,
  readOnly,
  onCreateTask,
}: {
  kind: "bullets" | "takeaways";
  // Takeaways of a saved note: "Create a task from this takeaway" (saved items only).
  onCreateTask?: (item: DraftItem & { id: number }) => void;
  items: DraftItem[];
  onChange: (items: DraftItem[]) => void;
  max: number;
  readOnly: boolean;
}) {
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const label = (index: number) =>
    tr(kind === "bullets" ? "Bullet point {number}" : "Key takeaway {number}", { number: localNumber(index + 1) });

  // After a move, an add or a delete, the focus follows the item (or its neighbour).
  useEffect(() => {
    if (!focusKey) return;
    fields.current.get(focusKey)?.focus();
    setFocusKey(null);
  }, [focusKey, items]);

  const move = (index: number, step: -1 | 1) => {
    const target = index + step;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
    setFocusKey(next[target].key);
    setAnnouncement(tr("Moved to position {p0} of {p1}", { p0: localNumber(target + 1), p1: localNumber(items.length) }));
  };

  const remove = (index: number) => {
    const next = items.filter((_, i) => i !== index);
    onChange(next);
    const neighbour = next[Math.min(index, next.length - 1)];
    if (neighbour) setFocusKey(neighbour.key);
    setAnnouncement(tr("Item removed"));
  };

  const add = () => {
    const item = { key: newItemKey(), content: "" };
    onChange([...items, item]);
    setFocusKey(item.key);
  };

  return (
    <div className="editable-list">
      {!items.length && (
        <p className="subtle note-items-empty">
          {tr(kind === "bullets" ? "No bullet points yet." : "No key takeaways yet.")}
        </p>
      )}
      {items.map((item, index) => (
        <div className="editable-item" key={item.key}>
          <span className={kind === "bullets" ? "bullet-dot" : "takeaway-star"} aria-hidden="true">
            {kind === "takeaways" && <Icon name="spark" size={14} />}
          </span>
          <textarea
            ref={(element) => {
              if (element) fields.current.set(item.key, element);
              else fields.current.delete(item.key);
            }}
            dir="auto"
            aria-label={label(index)}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            value={item.content}
            rows={2}
            maxLength={NOTE_ITEM_MAX}
            readOnly={readOnly}
            onChange={(e) => onChange(items.map((it, i) => (i === index ? { ...it, content: e.target.value } : it)))}
            onKeyDown={(e) => {
              if (readOnly || !e.altKey) return;
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                move(index, e.key === "ArrowUp" ? -1 : 1);
              }
            }}
          />
          {onCreateTask && item.id !== undefined && item.content.trim() && (
            <button
              type="button"
              className="icon-button takeaway-task"
              aria-label={tr("Create a task from {p0}", { p0: label(index) })}
              title={tr("Create a task from this takeaway")}
              onClick={() => onCreateTask({ ...item, id: item.id! })}
            >
              <Icon name="check" size={13} />
            </button>
          )}
          {!readOnly && (
            <div className="item-actions">
              <button
                type="button"
                className="icon-button"
                aria-label={tr("Move {p0} up", { p0: label(index) })}
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                <Icon name="chevron" size={13} className="rotate-up" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={tr("Move {p0} down", { p0: label(index) })}
                disabled={index === items.length - 1}
                onClick={() => move(index, 1)}
              >
                <Icon name="chevron" size={13} className="rotate-90" />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={tr("Remove {p0}", { p0: label(index) })}
                onClick={() => remove(index)}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          )}
        </div>
      ))}
      {!readOnly && (
        <button type="button" className="text-button add-item" onClick={add} disabled={items.length >= max}>
          <Icon name="plus" size={14} />
          {tr(kind === "bullets" ? "Add a bullet point" : "Add a takeaway")}
        </button>
      )}
      {!readOnly && items.length >= max && (
        <p className="subtle" role="status">
          {tr(kind === "bullets" ? "A note can have up to {p0} bullet points." : "A note can have up to {p0} key takeaways.", {
            p0: localNumber(max),
          })}
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}
