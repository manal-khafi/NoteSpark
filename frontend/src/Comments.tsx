import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Icon } from "./App";
import { commentBody, commentParts, editableText, mentionAt, type CommentPerson } from "./commentText";
import { getLocale, localNumber, t, useI18n } from "./i18n";
import { relativeTime } from "./notificationText";
import { personName } from "./personName";
import * as commentService from "./services/commentService";
import { COMMENT_MAX, type CommentItem, type CommentTarget } from "./services/commentService";
import { useWorkspace } from "./WorkspaceHub";
import { Dialog, ErrorText, Spinner } from "./WorkspacePeople";
import "./comments.css";

// The comments of a note or a task. What each person can do comes from the server with each
// comment. The text is always plain text: React escapes it, and nothing in it becomes a link.

type Draft = { text: string; picked: CommentPerson[] };
const NO_DRAFT: Draft = { text: "", picked: [] };
// Text not posted yet, kept while the app is open (closing a panel doesn't lose it).
const drafts = new Map<string, Draft>();
const bodyOf = (draft: Draft) => commentBody(draft.text, draft.picked).trim();

export default function Comments({
  workspaceId,
  target,
  audience,
  focusId = null,
  onNotify,
}: {
  workspaceId: number;
  target: CommentTarget;
  // Who reads these comments, in a sentence (a translation key).
  audience: string;
  // A comment to show (from a mention).
  focusId?: number | null;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const headingId = useId();
  const { kind, id } = target;
  const draftKey = `${hub.userId}:${kind}:${id}`;
  const [comments, setComments] = useState<CommentItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [earlier, setEarlier] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [people, setPeople] = useState<CommentPerson[]>([]);
  const [draft, setDraftState] = useState<Draft>(() => drafts.get(draftKey) ?? NO_DRAFT);
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<CommentItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const list = useRef<HTMLUListElement>(null);

  const setDraft = (next: Draft) => {
    setDraftState(next);
    if (next.text) drafts.set(draftKey, next);
    else drafts.delete(draftKey);
  };

  const load = useCallback(async () => {
    setError("");
    try {
      const page = await commentService.listComments(workspaceId, { kind, id });
      // A mention can be older than the first page.
      while (focusId && page.earlierCursor && !page.comments.some((c) => c.id === focusId) && page.comments[0].id > focusId) {
        const more = await commentService.listComments(workspaceId, { kind, id }, page.earlierCursor);
        page.comments.unshift(...more.comments);
        page.earlierCursor = more.earlierCursor;
      }
      setComments(page.comments);
      setTotal(page.total);
      setEarlier(page.earlierCursor);
    } catch (e) {
      setError(commentService.commentErrorMessage(e));
    }
  }, [workspaceId, kind, id, focusId]);
  useEffect(() => {
    void load();
  }, [load]);

  // Who can be mentioned: read again when a comment is posted (it can add someone).
  const personal = hub.space.personal;
  useEffect(() => {
    if (personal) return;
    let live = true;
    commentService
      .listMentionable(workspaceId, { kind, id })
      .then((found) => live && setPeople(found))
      // Without the list, comments still work, only without suggestions.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [workspaceId, kind, id, personal, total]);

  // Shows the comment of a mention, once.
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (!focusId || !comments || shown.current === focusId) return;
    // After the panel has moved its own focus and the sections above have loaded.
    const timer = window.setTimeout(() => {
      shown.current = focusId;
      const element = list.current?.querySelector<HTMLElement>(`[data-comment="${focusId}"]`);
      element?.scrollIntoView({ block: "center" });
      element?.focus({ preventScroll: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [focusId, comments]);

  const showEarlier = async () => {
    if (!earlier) return;
    setLoadingEarlier(true);
    try {
      const page = await commentService.listComments(workspaceId, target, earlier);
      setComments((current) => [...page.comments, ...(current ?? [])]);
      setEarlier(page.earlierCursor);
      setError("");
    } catch (e) {
      setError(commentService.commentErrorMessage(e));
    } finally {
      setLoadingEarlier(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    setDeleteError("");
    try {
      await commentService.deleteComment(workspaceId, target, deleting.id);
      setComments((current) => current?.filter((c) => c.id !== deleting.id) ?? null);
      setTotal((n) => n - 1);
      setDeleting(null);
      onNotify("Comment deleted");
    } catch (e) {
      setDeleteError(commentService.commentErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="comments" aria-labelledby={headingId}>
      <h2 id={headingId}>
        {t("Comments")} <span>{localNumber(total)}</span>
      </h2>
      <p className="comments-audience">{t(audience)}</p>
      {earlier !== null && (
        <button type="button" className="button" disabled={loadingEarlier} onClick={() => void showEarlier()}>
          {loadingEarlier && <Spinner />}
          {t("Show earlier comments")}
        </button>
      )}
      {error ? (
        <div className="hub-load-error" role="alert">
          <p className="hub-error">{t(error)}</p>
          <button type="button" className="button" onClick={() => void load()}>
            {t("Try again")}
          </button>
        </div>
      ) : comments === null ? (
        <p className="hub-empty" role="status">
          <Spinner /> {t("Loading...")}
        </p>
      ) : (
        !comments.length && <p className="comments-empty">{t("No comments yet.")}</p>
      )}
      <ul ref={list} className="comments-list">
        {comments?.map((comment) => (
          <li key={comment.id} data-comment={comment.id} tabIndex={-1} className={comment.id === focusId ? "is-target" : undefined}>
            <div className="comment-head">
              <strong dir="auto">{personName(comment.author.name, t)}</strong>
              <time dateTime={comment.createdAt} title={new Date(comment.createdAt).toLocaleString(getLocale())}>
                {relativeTime(comment.createdAt)}
              </time>
              {comment.editedAt && <span>{t("Edited")}</span>}
              {editing !== comment.id && (
                <span className="comment-actions">
                  {comment.permissions.edit && (
                    <button type="button" className="text-button" onClick={() => setEditing(comment.id)}>
                      {t("Edit")}
                    </button>
                  )}
                  {comment.permissions.delete && (
                    <button
                      type="button"
                      className="text-button danger-text"
                      onClick={() => {
                        setDeleteError("");
                        setDeleting(comment);
                      }}
                    >
                      {t("Delete")}
                    </button>
                  )}
                </span>
              )}
            </div>
            {editing === comment.id ? (
              <EditComment
                comment={comment}
                people={people}
                onCancel={() => setEditing(null)}
                onSave={async (body) => {
                  const saved = await commentService.saveComment(workspaceId, target, body, comment.id);
                  setComments((current) => current?.map((c) => (c.id === saved.id ? saved : c)) ?? null);
                  setEditing(null);
                }}
              />
            ) : (
              <p className="comment-text" dir="auto">
                {commentParts(comment.body, comment.mentions).map((part, i) =>
                  "text" in part ? part.text : <bdi key={i} className="comment-mention">@{personName(part.mention.name, t)}</bdi>,
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
      {comments && (
        <Composer
          label={t("Write a comment")}
          submit={t("Post comment")}
          draft={draft}
          onDraft={setDraft}
          people={people}
          onSubmit={async (body) => {
            const saved = await commentService.saveComment(workspaceId, target, body);
            setComments((current) => [...(current ?? []), saved]);
            setTotal((n) => n + 1);
            setDraft(NO_DRAFT);
          }}
        />
      )}
      {deleting && (
        <Dialog
          alert
          title={t("Delete this comment?")}
          busy={busy}
          onClose={() => setDeleting(null)}
          onSubmit={() => void remove()}
          actions={
            <>
              <button type="button" className="button" disabled={busy} onClick={() => setDeleting(null)} autoFocus>
                {t("Cancel")}
              </button>
              <button type="submit" className="button danger" disabled={busy}>
                {busy && <Spinner />}
                {t("Delete")}
              </button>
            </>
          }
        >
          <p>{t("It is deleted for everyone who can see it. This can’t be undone.")}</p>
          <ErrorText error={deleteError} />
        </Dialog>
      )}
    </section>
  );
}

function EditComment({
  comment,
  people,
  onSave,
  onCancel,
}: {
  comment: CommentItem;
  people: CommentPerson[];
  onSave: (body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({ text: editableText(comment.body, comment.mentions), picked: comment.mentions });
  return (
    <Composer label={t("Edit comment")} submit={t("Save")} draft={draft} onDraft={setDraft} people={people} onSubmit={onSave} onCancel={onCancel} />
  );
}

// The text box with the list of people under it after "@": arrows and Enter, or a tap.
function Composer({
  label,
  submit,
  draft,
  onDraft,
  people,
  onSubmit,
  onCancel,
}: {
  label: string;
  submit: string;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  people: CommentPerson[];
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const ids = { box: useId(), list: useId() };
  const box = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Where to put the caret once a picked name is in the text.
  const moveTo = useRef<number | null>(null);
  useEffect(() => {
    if (moveTo.current === null) return;
    box.current?.focus();
    box.current?.setSelectionRange(moveTo.current, moveTo.current);
    moveTo.current = null;
  }, [draft.text]);
  useEffect(() => {
    if (onCancel) box.current?.focus();
    // Only when an edit opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mention = caret === null ? null : mentionAt(draft.text, caret, people);
  const index = mention ? Math.min(active, mention.matches.length - 1) : 0;
  const body = bodyOf(draft);
  const left = COMMENT_MAX - Array.from(body).length;

  const type = (text: string, position: number) => {
    onDraft({ ...draft, text });
    setCaret(position);
    setActive(0);
  };
  const pick = (person: CommentPerson) => {
    if (!mention || caret === null) return;
    const before = `${draft.text.slice(0, mention.start)}@${person.name} `;
    moveTo.current = before.length;
    onDraft({ text: before + draft.text.slice(caret).replace(/^ /, ""), picked: [...draft.picked, person] });
    setCaret(null);
  };
  const startMention = () => {
    const at = box.current?.selectionStart ?? draft.text.length;
    const before = draft.text.slice(0, at);
    const added = before && !/\s$/.test(before) ? " @" : "@";
    moveTo.current = at + added.length;
    type(before + added + draft.text.slice(at), at + added.length);
  };
  const send = async () => {
    if (busy || !body || left < 0) return;
    setBusy(true);
    setError("");
    setCaret(null);
    try {
      await onSubmit(body);
    } catch (e) {
      setError(commentService.commentErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (!mention) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void send();
      } else if (e.key === "Escape" && onCancel) {
        e.stopPropagation();
        onCancel();
      }
      return;
    }
    const count = mention.matches.length;
    if (e.key === "ArrowDown") setActive((index + 1) % count);
    else if (e.key === "ArrowUp") setActive((index + count - 1) % count);
    else if (e.key === "Enter" || e.key === "Tab") pick(mention.matches[index]);
    else if (e.key === "Escape") setCaret(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="comment-composer">
      <label htmlFor={ids.box} className="sr-only">
        {label}
      </label>
      <textarea
        id={ids.box}
        ref={box}
        dir="auto"
        rows={3}
        placeholder={label}
        value={draft.text}
        readOnly={busy}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={mention !== null}
        aria-controls={mention ? ids.list : undefined}
        aria-activedescendant={mention ? `${ids.list}-${index}` : undefined}
        onChange={(e) => type(e.target.value, e.target.selectionStart)}
        onKeyDown={onKeyDown}
        onBlur={() => setCaret(null)}
      />
      {mention && (
        <ul id={ids.list} className="comment-people" role="listbox" aria-label={t("People you can mention")}>
          {mention.matches.map((person, i) => (
            <li
              key={person.id}
              id={`${ids.list}-${i}`}
              role="option"
              aria-selected={i === index}
              dir="auto"
              ref={i === index ? (element) => element?.scrollIntoView({ block: "nearest" }) : undefined}
              // Keeps the focus (and the phone's keyboard) in the text box.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(person)}
            >
              {person.name}
            </li>
          ))}
        </ul>
      )}
      <ErrorText error={error} />
      <div className="comment-composer-actions">
        {people.length > 0 && (
          <button type="button" className="text-button" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={startMention}>
            <Icon name="users" size={16} />
            {t("Mention someone")}
          </button>
        )}
        {left < 200 && (
          <span className={left < 0 ? "comment-too-long" : undefined} role="status">
            {left < 0 ? t("This comment is too long.") : t("Characters left: {count}", { count: localNumber(left) })}
          </span>
        )}
        <span className="comment-composer-end">
          {onCancel && (
            <button type="button" className="button" disabled={busy} onClick={onCancel}>
              {t("Cancel")}
            </button>
          )}
          <button type="button" className="button primary" disabled={busy || !body || left < 0} onClick={() => void send()}>
            {busy && <Spinner />}
            {submit}
          </button>
        </span>
      </div>
    </div>
  );
}
