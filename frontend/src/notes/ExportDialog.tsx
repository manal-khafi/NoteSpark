import { useEffect, useMemo, useRef, useState } from "react";
import { saveFile } from "../AccountData";
import { getLocale, localDate, t as tr, useI18n } from "../i18n";
import { personName } from "../personName";
import { isAppleMobile, isInstalledApp } from "../pwa/installPrompt";
import { NOTE_TYPE_LABELS } from "../types/noteTypes";
import type { NoteDetail } from "../types/noteTypes";
import { TASK_COLUMN_LABELS, TASK_PRIORITY_LABELS, TASK_REPEAT_LABELS } from "../types/taskTypes";
import type { NoteTask } from "../types/taskTypes";
import { Dialog, ErrorText, Spinner } from "../WorkspacePeople";
import PrintNote from "./PrintNote";
import { buildNoteExport } from "./noteExport";
import { openPrint } from "./printPage";

// Export a note to PDF (the browser's print window) or Word (a file made in the browser). The
// editor reads the note and its tasks again before this opens with them; until then `source` is
// null. Nothing is sent or stored anywhere.
export default function ExportDialog({ source, onClose }: { source: { note: NoteDetail; tasks: NoteTask[] } | null; onClose: () => void }) {
  const { language } = useI18n();
  const [fontsReady, setFontsReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [printFailed, setPrintFailed] = useState(false);
  const [error, setError] = useState("");
  // An installed iPhone app can't be trusted to download: the file goes to the Share menu, which
  // only opens from a tap. The first tap makes the file, the second one shares it.
  const [toShare, setToShare] = useState<File | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  const apple = isAppleMobile(navigator.userAgent, navigator.maxTouchPoints);

  const note = useMemo(
    () =>
      source &&
      buildNoteExport(source.note, source.tasks, {
        language,
        t: tr,
        date: (value) => localDate(value, { dateStyle: "long" }),
        noteType: NOTE_TYPE_LABELS[source.note.noteType],
        person: (name) => personName(name, tr),
        columns: TASK_COLUMN_LABELS,
        priorities: TASK_PRIORITY_LABELS,
        repeats: TASK_REPEAT_LABELS,
      }),
    [source, language],
  );
  const ready = note !== null && fontsReady;

  // The page to print is hidden, so the browser hasn't loaded its fonts yet: without this the
  // first PDF could come out in another font. Never a reason to stop.
  useEffect(() => {
    if (!note) return;
    let open = true;
    const style = getComputedStyle(document.documentElement);
    const text = JSON.stringify(note);
    const loads = ["--font-inter", "--font-noto-sans-arabic"].flatMap((name) => {
      const family = style.getPropertyValue(name).trim();
      return family ? [400, 700].map((weight) => document.fonts.load(`${weight} 16px ${family}`, text)) : [];
    });
    const wait = new Promise((resolve) => window.setTimeout(resolve, 4000));
    void Promise.race([Promise.allSettled(loads), wait]).then(() => open && setFontsReady(true));
    return () => {
      open = false;
    };
  }, [note]);

  // Browsers suggest the page's title as the PDF's name.
  useEffect(() => {
    if (!note) return;
    const title = document.title;
    document.title = note.fileName;
    return () => {
      document.title = title;
    };
  }, [note]);

  useEffect(() => {
    if (ready) first.current?.focus();
  }, [ready]);

  const print = async () => {
    setError("");
    setPrintFailed(false);
    if (!(await openPrint(window))) setPrintFailed(true);
  };

  const word = async () => {
    if (!note) return;
    setError("");
    setWorking(true);
    try {
      const { WORD_TYPE, wordFile } = await import("./noteWord");
      const blob = await wordFile(note);
      const name = `${note.fileName}.docx`;
      const file = new File([blob], name, { type: WORD_TYPE });
      if (apple && isInstalledApp() && navigator.canShare?.({ files: [file] })) setToShare(file);
      else {
        saveFile(name, blob, WORD_TYPE);
        onClose();
      }
    } catch {
      setError(navigator.onLine ? "The Word file couldn’t be created. Please try again." : "You’re offline. Connect to the internet and try again.");
    } finally {
      setWorking(false);
    }
  };

  const share = async () => {
    if (!toShare) return;
    try {
      await navigator.share({ files: [toShare] });
      onClose();
    } catch (e) {
      // Closing the Share menu is not an error.
      if ((e as Error).name !== "AbortError") setError("The file couldn’t be shared. Open NoteSpark in Safari and try again there.");
    }
  };

  return (
    <>
      {note && <PrintNote note={note} />}
      <Dialog
        title={tr("Export this note")}
        busy={working}
        onClose={onClose}
        onSubmit={() => undefined}
        actions={
          <button type="button" className="button" disabled={working} onClick={onClose}>
            {tr("Close")}
          </button>
        }
      >
        <p>{tr("Includes the text, bullet points, takeaways and tasks you can see. Comments are not included.")}</p>
        {!ready && (
          <p role="status">
            <Spinner /> {tr("Preparing your note...")}
          </p>
        )}
        <div className="export-choices">
          <button type="button" className="export-choice" ref={first} disabled={!ready || working} onClick={() => void print()}>
            <strong>{tr("PDF")}</strong>
            <span>
              {apple
                ? tr("Opens the print window. Tap the Share button there, then “Save to Files”.")
                : tr("Opens the print window. Choose “Save as PDF” there.")}
            </span>
          </button>
          {toShare ? (
            <button type="button" className="export-choice" autoFocus onClick={() => void share()}>
              <strong>{tr("Save the Word file")}</strong>
              <span>{tr("Your file is ready. Tap here, then “Save to Files”.")}</span>
            </button>
          ) : (
            <button type="button" className="export-choice" disabled={!ready || working} onClick={() => void word()}>
              <strong>
                {working && <Spinner />} {tr("Word")}
              </strong>
              <span>{tr("A .docx file you can edit.")}</span>
            </button>
          )}
        </div>
        {printFailed && (
          <p className="export-help" role="alert">
            {apple
              ? tr("The print window didn’t open. Open NoteSpark in Safari and export from there, or use the Word file.")
              : tr("The print window didn’t open. Open NoteSpark in Chrome, Edge, Firefox or Safari and export from there, or use the Word file.")}
          </p>
        )}
        <ErrorText error={error} />
      </Dialog>
    </>
  );
}
