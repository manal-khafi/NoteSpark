import { OAuth2Client } from "google-auth-library";

// Only verifies Google ID tokens (no client secret). Shared so Google's public keys are cached.
export const googleClient = new OAuth2Client();
