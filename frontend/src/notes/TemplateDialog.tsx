import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../App";
import { getLocale, t as tr, useI18n } from "../i18n";
import { NOTE_TYPES, NOTE_TYPE_LABELS } from "../types/noteTypes";
import type { NoteType } from "../types/noteTypes";
import { Dialog } from "../WorkspacePeople";
import { TEMPLATES, TEMPLATE_LANGUAGES, TEMPLATE_LANGUAGE_NAMES } from "./noteTemplates";
import type { TemplateLanguage } from "./noteTemplates";
import "../templates.css";

// Choose a built-in template. When the note already has text, a second step says that the template
// goes below it; nothing is ever replaced.
export default function TemplateDialog({
  hasText,
  onChoose,
  onClose,
}: {
  hasText: boolean;
  onChoose: (type: NoteType, language: TemplateLanguage) => void;
  onClose: () => void;
}) {
  useI18n();
  const id = useId();
  const [language, setLanguage] = useState<TemplateLanguage>(getLocale().slice(0, 2) as TemplateLanguage);
  const [chosen, setChosen] = useState<NoteType | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (chosen) confirm.current?.focus();
    else list.current?.querySelector("button")?.focus();
  }, [chosen]);

  if (chosen)
    return (
      <Dialog
        title={tr("Add the template below your text?")}
        busy={false}
        onClose={onClose}
        onSubmit={() => onChoose(chosen, language)}
        actions={
          <>
            <button type="button" className="button" onClick={onClose}>
              {tr("Cancel")}
            </button>
            <button type="submit" className="button primary" ref={confirm}>
              {tr("Add below")}
            </button>
          </>
        }
      >
        <p>{tr("This note already has text. It stays as it is, and the headings are added after it.")}</p>
      </Dialog>
    );

  return (
    <Dialog
      title={tr("Choose a template")}
      busy={false}
      onClose={onClose}
      onSubmit={() => undefined}
      actions={
        <button type="button" className="button" onClick={onClose}>
          {tr("Cancel")}
        </button>
      }
    >
      <p>{tr("Headings to fill in. You can change or delete them.")}</p>
      <div className="template-language">
        <label htmlFor={`${id}-language`}>{tr("Template language")}</label>
        <select id={`${id}-language`} value={language} onChange={(e) => setLanguage(e.target.value as TemplateLanguage)}>
          {TEMPLATE_LANGUAGES.map((code) => (
            <option key={code} value={code} lang={code}>
              {TEMPLATE_LANGUAGE_NAMES[code]}
            </option>
          ))}
        </select>
      </div>
      <div className="template-list" ref={list}>
        {NOTE_TYPES.map((type) => (
          <button key={type} type="button" className="template-option" onClick={() => (hasText ? setChosen(type) : onChoose(type, language))}>
            <strong>
              <Icon name="note" size={16} /> {tr(NOTE_TYPE_LABELS[type])}
            </strong>
            <span dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
              {TEMPLATES[language][type].join(" · ")}
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
