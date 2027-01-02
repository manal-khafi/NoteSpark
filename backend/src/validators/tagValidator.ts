import { z } from "zod";
import { MAX_TAGS_PER_NOTE, TAG_COLORS, TAG_NAME_MAX } from "../types/tagTypes";

export const TAG_NAME_ERROR = `Use a tag name between 1 and ${TAG_NAME_MAX} characters.`;
export const TAG_HASH_ERROR = "Start the tag name without #.";
export const TAG_COLOR_ERROR = "Choose one of the tag colors.";
export const TAG_UPDATE_EMPTY = "Change the name or the color.";
export const NOTE_TAG_LIMIT = `A note can have up to ${MAX_TAGS_PER_NOTE} of your tags.`;
const TAG_IDS_ERROR = "Choose tags from your list.";

// Trimmed, with every run of spaces (tabs, new lines...) turned into one space. Length counts
// characters, not UTF-16 units, so an emoji is one. Control characters are refused.
export const tagNameSchema = z
  .string({ error: TAG_NAME_ERROR })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .refine((value) => value.length > 0 && Array.from(value).length <= TAG_NAME_MAX, TAG_NAME_ERROR)
  .refine((value) => !value.startsWith("#"), TAG_HASH_ERROR)
  .refine((value) => !/\p{Cc}/u.test(value), TAG_NAME_ERROR);

export const tagColorSchema = z.enum(TAG_COLORS, { error: TAG_COLOR_ERROR });

export const createTagSchema = z.strictObject(
  { name: tagNameSchema, color: tagColorSchema.optional() },
  { error: "Invalid request." },
);

export const updateTagSchema = z
  .strictObject({ name: tagNameSchema.optional(), color: tagColorSchema.optional() }, { error: "Invalid request." })
  .refine((body) => body.name !== undefined || body.color !== undefined, TAG_UPDATE_EMPTY);

const tagId = z
  .number({ error: TAG_IDS_ERROR })
  .int(TAG_IDS_ERROR)
  .positive(TAG_IDS_ERROR)
  .max(2_147_483_647, TAG_IDS_ERROR);

// PUT /notes/:noteId/tags: the complete list of the caller's tags for that note (repeats are
// ignored). An empty list removes all of them.
export const replaceNoteTagsSchema = z.strictObject(
  {
    tagIds: z
      .array(tagId, { error: TAG_IDS_ERROR })
      .transform((ids) => [...new Set(ids)])
      .refine((ids) => ids.length <= MAX_TAGS_PER_NOTE, NOTE_TAG_LIMIT),
  },
  { error: "Invalid request." },
);

// POST /notes/:noteId/tags: an existing tag of the caller (same name, any case), or a new one
// with this name (and color).
export const attachTagByNameSchema = createTagSchema;

// POST /notes/:noteId/tags/suggest. allowExternal: the person accepted the external-provider notice.
export const suggestTagsSchema = z.strictObject(
  { allowExternal: z.boolean({ error: "allowExternal must be true or false." }).default(false) },
  { error: "Invalid request." },
);

// For the notes list (owned by the notes module): ?tagId=3, or ?tagIds=3,5&tagMatch=all.
// Gives { tagIds, mode }, or tagIds: [] when there is no tag filter. Pass them to
// findNoteIdsByTags (see backend/TAGS.md).
const idList = z
  .string()
  .regex(/^\d{1,10}(,\d{1,10})*$/, TAG_IDS_ERROR)
  .transform((value) => value.split(",").map(Number))
  .pipe(z.array(tagId).max(MAX_TAGS_PER_NOTE, `Filter by up to ${MAX_TAGS_PER_NOTE} tags.`));

export const tagFilterQuery = z
  .object({
    tagId: z.coerce.number({ error: TAG_IDS_ERROR }).pipe(tagId).optional(),
    tagIds: idList.optional(),
    tagMatch: z.enum(["any", "all"], { error: "tagMatch must be any or all." }).default("any"),
  })
  .transform(({ tagId: one, tagIds, tagMatch }) => ({
    tagIds: [...new Set([...(one ? [one] : []), ...(tagIds ?? [])])],
    mode: tagMatch,
  }));

export type CreateTagInput = z.infer<typeof createTagSchema>;
export type SuggestTagsInput = z.infer<typeof suggestTagsSchema>;
export type UpdateTagInput = z.infer<typeof updateTagSchema>;
export type TagFilter = z.infer<typeof tagFilterQuery>;
