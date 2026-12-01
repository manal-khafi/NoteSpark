import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t, useI18n } from "./i18n";

type Field = HTMLInputElement | HTMLTextAreaElement;
const normalRows = [
  ["ذ", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩", "٠", "-", "="],
  ["ض", "ص", "ث", "ق", "ف", "غ", "ع", "ه", "خ", "ح", "ج", "د"],
  ["ش", "س", "ي", "ب", "ل", "ا", "ت", "ن", "م", "ك", "ط"],
  ["ئ", "ء", "ؤ", "ر", "لا", "ى", "ة", "و", "ز", "ظ"],
];
const shiftRows = [
  ["ّ", "!", "@", "#", "$", "٪", "^", "&", "*", ")", "(", "_", "+"],
  ["َ", "ً", "ُ", "ٌ", "لإ", "إ", "‘", "÷", "×", "؛", "<", ">"],
  ["ِ", "ٍ", "]", "[", "لأ", "أ", "ـ", "،", "/", ":", '"'],
  ["~", "ْ", "}", "{", "لآ", "آ", "’", ",", ".", "؟"],
];
export function replaceSelection(value: string, start: number, end: number, key: string) {
  if (key === "Backspace") {
    if (start === end && start > 0) start -= Array.from(value.slice(0, start)).pop()!.length;
    return { value: value.slice(0, start) + value.slice(end), caret: start };
  }
  return { value: value.slice(0, start) + key + value.slice(end), caret: start + key.length };
}
function KeyboardIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="2" y="5" width="20" height="14" rx="3" />
      <path d="M6 9h1m4 0h1m4 0h1M6 12h1m4 0h1m4 0h1M7 16h10" />
    </svg>
  );
}
export default function ArabicKeyboard() {
  const { language } = useI18n();
  const [desktop, setDesktop] = useState(false);
  const [fields, setFields] = useState<{ field: Field; x: number; y: number }[]>([]);
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(false);
  const [position, setPosition] = useState({ x: 16, y: 16 });
  const target = useRef<Field | null>(null);
  const selection = useRef({ start: 0, end: 0 });
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1025px) and (pointer: fine)");
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const enabled = language === "ar" && desktop;
  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      setFields([]);
      return;
    }
    let frame = 0;
    const eligible = (field: Field) =>
      !field.disabled && !field.readOnly &&
      (field instanceof HTMLTextAreaElement || ["text", "search", "tel", "url"].includes(field.type)) &&
      !/password|email/.test(field.autocomplete) && !field.closest(".auth-password-input");
    const scan = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const candidates = Array.from(document.querySelectorAll<Field>("input, textarea")).filter(eligible);
        setFields(
          candidates.flatMap((field) => {
            const rect = field.getBoundingClientRect();
            const style = getComputedStyle(field);
            return rect.width > 60 &&
              rect.height > 20 &&
              rect.bottom > 0 &&
              rect.top < innerHeight &&
              rect.right > 0 &&
              rect.left < innerWidth &&
              style.visibility !== "hidden" &&
              !field.closest(".sidebar:not(.open)")
              ? [{ field, x: rect.left + 5, y: rect.top + Math.min((rect.height - 28) / 2, 10) }]
              : [];
          }),
        );
        if (target.current && !target.current.isConnected) {
          setOpen(false);
          target.current = null;
        }
      });
    };
    const remember = () => {
      const active = document.activeElement;
      if (
        (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
        active.selectionStart !== null && eligible(active)
      ) {
        target.current = active;
        selection.current = {
          start: active.selectionStart,
          end: active.selectionEnd ?? active.selectionStart,
        };
      }
    };
    const focus = () => {
      const active = document.activeElement;
      if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && !eligible(active)) {
        target.current = null; setOpen(false);
      } else if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && target.current !== active) {
        setOpen(false);
      }
      remember();
      scan();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const observer = new MutationObserver((records) => {
      if (records.every((record) => (record.target as Element).closest?.("[data-keyboard-ui]")))
        return;
      scan();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "type", "disabled", "readonly", "style"],
    });
    scan();
    document.addEventListener("selectionchange", remember);
    document.addEventListener("focusin", focus);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", scan, true);
    window.addEventListener("resize", scan);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", remember);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", scan, true);
      window.removeEventListener("resize", scan);
    };
  }, [enabled]);
  const safePosition = (x: number, y: number) => {
    const width = Math.min(760, innerWidth - 32),
      height = panel.current?.offsetHeight || 320;
    x = Math.max(16, Math.min(x, innerWidth - width - 16));
    y = Math.max(12, Math.min(y, innerHeight - height - 12));
    const field = target.current?.getBoundingClientRect();
    if (
      field &&
      x < field.right &&
      x + width > field.left &&
      y < field.bottom + 8 &&
      y + height > field.top - 8
    ) {
      if (field.top > height + 20) y = field.top - height - 12;
      else if (innerHeight - field.bottom > height + 20) y = field.bottom + 12;
      else {
        y = innerHeight - height - 12;
        target.current?.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
    return { x, y };
  };
  const showFor = (field: Field) => {
    target.current = field;
    field.focus({ preventScroll: true });
    selection.current = {
      start: field.selectionStart ?? field.value.length,
      end: field.selectionEnd ?? field.value.length,
    };
    const rect = field.getBoundingClientRect();
    setPosition(safePosition(rect.right - 760, rect.bottom + 12));
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => setPosition(current => safePosition(current.x, current.y)));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const typeKey = (key: string) => {
    const field = target.current;
    if (!field?.isConnected) {
      setOpen(false);
      return;
    }
    field.focus({ preventScroll: true });
    if (key === "Enter" && field instanceof HTMLInputElement) {
      field.form?.requestSubmit();
      return;
    }
    const change = replaceSelection(
      field.value,
      selection.current.start,
      selection.current.end,
      key === "Space" ? " " : key === "Enter" ? "\n" : key,
    );
    const setter = Object.getOwnPropertyDescriptor(
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(field, change.value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.setSelectionRange(change.caret, change.caret);
    selection.current = { start: change.caret, end: change.caret };
  };
  if (!enabled) return null;
  return createPortal(
    <div data-keyboard-ui>
      {fields.map(({ field, x, y }, i) => (
        <button
          className="arabic-keyboard-trigger"
          key={i}
          style={{ left: x, top: y }}
          type="button"
          aria-label={t("Open Arabic keyboard")}
          title={t("Open Arabic keyboard")}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => showFor(field)}
        >
          <KeyboardIcon />
        </button>
      ))}
      {open && (
        <div
          ref={panel}
          className="arabic-keyboard"
          dir="ltr"
          style={{ left: position.x, top: position.y }}
          role="region"
          aria-label={t("Arabic on-screen keyboard")}
          onPointerDown={(e) => {
            if (!(e.target as Element).closest(".arabic-keyboard-drag")) e.preventDefault();
          }}
        >
          <div
            className="arabic-keyboard-drag"
            onPointerDown={(e) => {
              e.preventDefault();
              if ((e.target as Element).closest("button")) return;
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                originX: position.x,
                originY: position.y,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (drag.current)
                setPosition(
                  safePosition(
                    drag.current.originX + e.clientX - drag.current.x,
                    drag.current.originY + e.clientY - drag.current.y,
                  ),
                );
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
          >
            <span>
              <KeyboardIcon />
              {t("Arabic keyboard")}
              <small>{t("Drag to move")}</small>
            </span>
            <button
              type="button"
              aria-label={t("Close keyboard")}
              onClick={() => {
                setOpen(false);
                target.current?.focus({ preventScroll: true });
              }}
            >
              ×
            </button>
          </div>
          <div className="arabic-keyboard-keys">
            {(shift ? shiftRows : normalRows).map((row, i) => (
              <div className="arabic-keyboard-row" key={i}>
                {row.map((key, j) => (
                  <button key={`${i}-${j}`} type="button" onClick={() => typeKey(key)}>
                    {key}
                  </button>
                ))}
                {i === 0 && (
                  <button
                    className="keyboard-wide"
                    type="button"
                    aria-label={t("Backspace")}
                    onClick={() => typeKey("Backspace")}
                  >
                    ⌫
                  </button>
                )}
                {i === 2 && (
                  <button className="keyboard-wide" type="button" onClick={() => typeKey("Enter")}>
                    {t("Enter")}
                  </button>
                )}
              </div>
            ))}
            <div className="arabic-keyboard-row">
              <button
                type="button"
                aria-pressed={shift}
                className={`keyboard-wide ${shift ? "selected" : ""}`}
                onClick={() => setShift((v) => !v)}
              >
                {t("Shift")}
              </button>
              {["،", "؛", "؟", "."].map((key) => (
                <button key={key} type="button" onClick={() => typeKey(key)}>
                  {key}
                </button>
              ))}
              <button type="button" className="keyboard-space" onClick={() => typeKey("Space")}>
                {t("Space")}
              </button>
              <button
                type="button"
                className="keyboard-wide"
                onClick={() => {
                  setOpen(false);
                  target.current?.focus();
                }}
              >
                {t("Close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
