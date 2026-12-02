import type { RequestHandler } from "express";
import type { ZodType } from "zod";
import { HttpError } from "../utils/errorUtils";

// Replaces req.body with the parsed (trimmed, normalized) data.
export function validateBody(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request.");
    }
    req.body = result.data;
    next();
  };
}
