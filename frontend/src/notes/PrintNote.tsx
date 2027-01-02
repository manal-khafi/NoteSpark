import { Fragment } from "react";
import { createPortal } from "react-dom";
import { subtaskBox } from "./noteExport";
import type { NoteExport } from "./noteExport";
import { pageMargin } from "./printPage";

// The note as a page to print, hidden on screen. export.css hides everything else on paper, so a
// menu, dialog or comment can never be printed. In the page only while the export dialog is open:
// printing at another moment works as before. Text is always rendered as text.
export default function PrintNote({ note }: { note: NoteExport }) {
  const margin = pageMargin(navigator.vendor);
  return createPortal(
    <article className="print-note" dir={note.direction} lang={note.language}>
      <style>{`@media print { @page { margin: ${margin}; } }`}</style>
      {/* A table only because browsers repeat its head and foot: the space at the top and bottom of every page. */}
      <table role="presentation" className={margin === "0" ? "print-own-margin" : undefined}>
        <thead aria-hidden="true">
          <tr>
            <td />
          </tr>
        </thead>
        <tfoot aria-hidden="true">
          <tr>
            <td />
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td>
              <h1 dir={note.title.direction}>{note.title.text}</h1>
              <ul className="print-details">
                {note.details.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
              {note.sections.map((section) => (
                <Fragment key={section.heading}>
                  <h2>{section.heading}</h2>
                  {section.kind === "text" &&
                    section.lines.map((line, i) => (
                      <p key={i} dir={line.direction}>
                        {line.text || "\u00A0"}
                      </p>
                    ))}
                  {section.kind === "list" && (
                    <ul>
                      {section.lines.map((line, i) => (
                        <li key={i} dir={line.direction}>
                          {line.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  {section.kind === "tasks" && (
                    <>
                      <ul>
                        {section.tasks.map((task, i) => (
                          <li key={i} dir={task.direction}>
                            {task.title}
                            <div className="print-muted" dir={note.direction}>
                              {task.details.map((text, j) => (
                                <Fragment key={j}>
                                  {j > 0 && " · "}
                                  <bdi>{text}</bdi>
                                </Fragment>
                              ))}
                            </div>
                            {task.subtasks.length > 0 && (
                              <ul className="print-subtasks">
                                {task.subtasks.map((subtask, j) => (
                                  <li key={j} dir={subtask.direction}>
                                    {/* \uFE0E: the plain sign, not an emoji. */}
                                    {`${subtaskBox(subtask.done)}\uFE0E ${subtask.text}`}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                      {section.limit && <p className="print-muted">{section.limit}</p>}
                    </>
                  )}
                </Fragment>
              ))}
            </td>
          </tr>
        </tbody>
      </table>
    </article>,
    document.body,
  );
}
