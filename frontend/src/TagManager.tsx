import { useCallback, useEffect, useId, useState } from "react";
import { localNumber, t as tr, useI18n } from "./i18n";
import { useWorkspace } from "./WorkspaceHub";
import { Dialog, ErrorText, LoadState, Spinner } from "./WorkspacePeople";
import TagChip from "./components/TagChip";
import TagPicker from "./components/TagPicker";
import * as memberService from "./services/memberService";
import * as tagService from "./services/tagService";
import { MAX_TAGS_PER_NOTE, MAX_TAGS_PER_WORKSPACE, TAG_COLORS, TAG_COLOR_LABELS } from "./types/tagTypes";
import type { Tag, TagColor, TagRef } from "./types/tagTypes";
import "./tags.css";

// The Tags page for real accounts: my personal tags in this workspace, from the API. Nobody
// else sees them. The demo keeps its own Tags page in App.tsx.

const LOST_ACCESS = "You no longer have access to this workspace.";

// Radio buttons with a swatch and the color's name (the color is never the only signal).
function ColorChoice({
  value,
  onChange,
  disabled,
}: {
  value: TagColor;
  onChange: (color: TagColor) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="tag-color-choice" disabled={disabled}>
      <legend>{tr("Color")}</legend>
      <div>
        {TAG_COLORS.map((color) => (
          <label key={color} className={`tag-color-option tag-tone-${color}`}>
            <input
              type="radio"
              name={name}
              value={color}
              checked={value === color}
              onChange={() => onChange(color)}
            />
            <span className="tag-chip-dot" aria-hidden="true" />
            {tr(TAG_COLOR_LABELS[color])}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function countLabel(count: number) {
  return count === 1 ? tr("1 note") : tr("{p0} notes", { p0: localNumber(count) });
}

export default function TagManager({
  search = "",
  onNotify,
}: {
  search?: string;
  onNotify: (text: string) => void;
}) {
  useI18n();
  const hub = useWorkspace();
  const workspaceId = hub.space.serverId!;
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<Tag | null>(null);
  const [deleting, setDeleting] = useState<Tag | null>(null);

  const handleError = useCallback(
    (error: unknown): string => {
      if (memberService.lostAccess(error)) {
        hub.dropWorkspace(LOST_ACCESS);
        return "";
      }
      return tagService.tagErrorMessage(error);
    },
    [hub],
  );

  const reload = useCallback(async () => {
    try {
      setTags((await tagService.listTags(workspaceId)).tags);
      setLoadError("");
    } catch (error) {
      setLoadError(handleError(error));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  useEffect(() => {
    setTags(null);
    setLoadError("");
    void reload();
  }, [reload]);

  const query = search.trim().toLocaleLowerCase();
  const shown = tags?.filter((tag) => tag.name.toLocaleLowerCase().includes(query)) ?? [];

  return (
    <>
      <CreateTag tags={tags} onCreated={reload} handleError={handleError} onNotify={onNotify} />
      <section className="tag-manager" aria-labelledby="tag-manager-title" aria-busy={!tags}>
        <div className="section-title tag-manager-title">
          <h2 id="tag-manager-title">
            {tr("Your tags ")}
            {tags && <span className="section-count">{localNumber(tags.length)}</span>}
          </h2>
          <span className="subtle">{tr("Only you can see your tags, even on notes shared with a team.")}</span>
        </div>
        {!tags && <LoadState error={loadError} onRetry={reload} />}
        {tags && !tags.length && (
          <div className="panel empty tag-empty">
            <h3>{tr("No tags yet")}</h3>
            <p>{tr("Create your first tag above to start organising your notes.")}</p>
          </div>
        )}
        {tags && tags.length > 0 && !shown.length && (
          <p className="hub-empty" role="status">
            {tr("No tags match your search.")}
          </p>
        )}
        {shown.length > 0 && (
          <ul className="tag-grid tag-manager-grid">
            {shown.map((tag) => (
              <li className="panel tag-card" key={tag.id}>
                <div className="tag-card-heading">
                  <span className={`tag-symbol tag-tone-${tag.color}`} aria-hidden="true">
                    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m20 13-7 7a2 2 0 0 1-3 0l-7-7V3h10l7 7a2 2 0 0 1 0 3Z" />
                      <circle cx="7.5" cy="7.5" r="1" />
                    </svg>
                  </span>
                  <div className="tag-actions">
                    <button
                      type="button"
                      className="text-button"
                      aria-label={tr("Edit {p0}", { p0: tag.name })}
                      onClick={() => setEditing(tag)}
                    >
                      {tr("Edit")}
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={tr("Delete {p0}", { p0: tag.name })}
                      onClick={() => setDeleting(tag)}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                      </svg>
                    </button>
                  </div>
                </div>
                <h3 dir="auto">{tag.name}</h3>
                <p>
                  {countLabel(tag.noteCount)} · {tr(TAG_COLOR_LABELS[tag.color])}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {tags && <PickerPreview tags={tags} onCreated={reload} handleError={handleError} />}
      {editing && (
        <EditTagDialog
          tag={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
            onNotify("Tag updated");
          }}
          handleError={handleError}
        />
      )}
      {deleting && (
        <DeleteTagDialog
          tag={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            setDeleting(null);
            await reload();
            onNotify("Tag deleted");
          }}
          handleError={handleError}
        />
      )}
    </>
  );
}

type Handlers = { handleError: (error: unknown) => string };

function CreateTag({
  tags,
  onCreated,
  handleError,
  onNotify,
}: Handlers & { tags: Tag[] | null; onCreated: () => Promise<void>; onNotify: (text: string) => void }) {
  const hub = useWorkspace();
  const inputId = useId();
  const [name, setName] = useState("");
  const [color, setColor] = useState<TagColor>("neutral");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const full = (tags?.length ?? 0) >= MAX_TAGS_PER_WORKSPACE;

  return (
    <div className="panel tag-create tag-create-server">
      <div>
        <h2>{tr("Good labels. Clear connections.")}</h2>
        <p className="subtle">{tr("Create a tag to bring related thoughts together.")}</p>
        {tags && (
          <p className="subtle tag-usage">
            {tr("{p0} of {p1} tags", { p0: localNumber(tags.length), p1: localNumber(MAX_TAGS_PER_WORKSPACE) })}
          </p>
        )}
      </div>
      <form
        className="tag-create-form"
        aria-busy={busy}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          const clean = tagService.normalizeTagName(name);
          const problem = tagService.tagNameError(clean);
          if (problem) {
            setError(problem);
            return;
          }
          setBusy(true);
          setError("");
          try {
            await tagService.createTag(hub.space.serverId!, clean, color);
            setName("");
            setColor("neutral");
            await onCreated();
            onNotify("Tag created");
          } catch (err) {
            setError(handleError(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          {tr("Tag name")}
        </label>
        <div className="tag-create-row">
          <input
            id={inputId}
            dir="auto"
            placeholder={tr("e.g. Bright ideas")}
            value={name}
            maxLength={60}
            disabled={full}
            aria-invalid={error ? true : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
            required
          />
          <button type="submit" className="button teal" disabled={busy || full || !tags}>
            {busy ? <Spinner /> : <span aria-hidden="true">+</span>}
            {tr("Create tag")}
          </button>
        </div>
        <ColorChoice value={color} onChange={setColor} disabled={busy || full} />
        {full && (
          <p className="hub-error" role="status">
            {tr("You can have up to {p0} tags in a workspace. Delete one to add another.", { p0: MAX_TAGS_PER_WORKSPACE })}
          </p>
        )}
        <ErrorText error={error} />
      </form>
    </div>
  );
}

function EditTagDialog({
  tag,
  onClose,
  onSaved,
  handleError,
}: Handlers & { tag: Tag; onClose: () => void; onSaved: () => Promise<void> }) {
  const hub = useWorkspace();
  const inputId = useId();
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState<TagColor>(tag.color);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      title={tr("Edit tag")}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        const clean = tagService.normalizeTagName(name);
        const problem = tagService.tagNameError(clean);
        if (problem) {
          setError(problem);
          return;
        }
        const changes = {
          ...(clean !== tag.name ? { name: clean } : {}),
          ...(color !== tag.color ? { color } : {}),
        };
        if (!Object.keys(changes).length) {
          onClose();
          return;
        }
        setBusy(true);
        setError("");
        try {
          await tagService.updateTag(hub.space.serverId!, tag.id, changes);
          await onSaved();
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {tr("Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy && <Spinner />}
            {tr("Save tag")}
          </button>
        </>
      }
    >
      <label htmlFor={inputId}>
        {tr("Tag name")}
        <input
          id={inputId}
          dir="auto"
          value={name}
          maxLength={60}
          autoFocus
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
          required
        />
      </label>
      <ColorChoice value={color} onChange={setColor} disabled={busy} />
      <div className="tag-edit-preview">
        <span className="subtle">{tr("Preview")}</span>
        <TagChip tag={{ name: tagService.normalizeTagName(name) || tag.name, color }} />
      </div>
      <ErrorText error={error} />
    </Dialog>
  );
}

function DeleteTagDialog({
  tag,
  onClose,
  onDeleted,
  handleError,
}: Handlers & { tag: Tag; onClose: () => void; onDeleted: () => Promise<void> }) {
  const hub = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog
      alert
      title={tr("Delete the “{p0}” tag? Notes will be kept.", { p0: tag.name })}
      busy={busy}
      onClose={onClose}
      onSubmit={async () => {
        setBusy(true);
        setError("");
        try {
          await tagService.deleteTag(hub.space.serverId!, tag.id);
          await onDeleted();
        } catch (e) {
          setError(handleError(e));
          setBusy(false);
        }
      }}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose} autoFocus>
            {tr("Keep tag")}
          </button>
          <button type="submit" className="button danger" disabled={busy}>
            {busy && <Spinner />}
            {tr("Delete tag")}
          </button>
        </>
      }
    >
      <p>
        {tag.noteCount > 0
          ? tr("It will be removed from {p0}. The notes themselves are kept.", { p0: countLabel(tag.noteCount) })
          : tr("It isn’t on any of your notes. No note is changed.")}
      </p>
      <ErrorText error={error} />
    </Dialog>
  );
}

// A safe place to try the picker before the notes editor uses it: the chips stay here and are
// never attached to a note, but a new name does become one of my tags.
function PickerPreview({
  tags,
  onCreated,
  handleError,
}: Handlers & { tags: Tag[]; onCreated: () => Promise<void> }) {
  const hub = useWorkspace();
  const [selected, setSelected] = useState<TagRef[]>([]);
  const [error, setError] = useState("");
  // Keeps the preview in step with renames, recolors and deletions.
  useEffect(() => {
    setSelected((current) =>
      current.flatMap((tag) => {
        const fresh = tags.find((t) => t.id === tag.id);
        return fresh ? [{ id: fresh.id, name: fresh.name, color: fresh.color }] : [];
      }),
    );
  }, [tags]);
  return (
    <section className="panel tag-preview" aria-labelledby="tag-preview-title">
      <h2 id="tag-preview-title">{tr("Try the tag picker")}</h2>
      <p className="subtle">
        {tr("This is how tags will look on a note. Nothing is attached to a note here; a new name is added to your tags.")}
      </p>
      <TagPicker
        label={tr("Tags on an example note")}
        options={tags}
        value={selected}
        max={MAX_TAGS_PER_NOTE}
        error={error}
        hint={tr("Type to search your tags. Press Enter or a comma to add.")}
        onAdd={async ({ tag, name }) => {
          setError("");
          if (tag) {
            setSelected((current) => [...current, tag]);
            return;
          }
          try {
            const created = await tagService.createTag(hub.space.serverId!, name);
            setSelected((current) => [...current, created]);
            await onCreated();
          } catch (e) {
            setError(handleError(e));
            throw e;
          }
        }}
        onRemove={(tag) => setSelected((current) => current.filter((t) => t.id !== tag.id))}
      />
    </section>
  );
}
