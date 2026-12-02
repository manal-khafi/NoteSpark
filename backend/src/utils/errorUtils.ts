export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    // Optional machine-readable code for the frontend, such as EMAIL_NOT_VERIFIED.
    public readonly code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
