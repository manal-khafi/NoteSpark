export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    // Optional machine-readable code for the frontend, such as EMAIL_NOT_VERIFIED.
    public readonly code?: string,
    // Optional extra fields for the response body, such as the workspaces that block an action.
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
