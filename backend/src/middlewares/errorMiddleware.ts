import type { ErrorRequestHandler, RequestHandler } from "express";
import { HttpError } from "../utils/errorUtils";

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ message: "Not found." });
};

// Every error response is { message } (plus { code } when set). No stack traces or database details.
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json(err.code ? { message: err.message, code: err.code } : { message: err.message });
    return;
  }
  // Malformed JSON or an oversized body from express.json().
  const status = typeof err?.status === "number" ? err.status : 500;
  if (status >= 400 && status < 500) {
    res.status(status).json({ message: "Invalid request." });
    return;
  }
  console.error("Unhandled error:", err instanceof Error ? err.name : typeof err);
  res.status(500).json({ message: "Something went wrong. Please try again." });
};
