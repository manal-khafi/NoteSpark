// Someone who deleted their account is stored as "Deleted user" (backend/ACCOUNT_DATA.md). Only
// people's names go through this, never titles or note text.
export const DELETED_NAME = "Deleted user";

export const personName = (name: string, translate: (key: string) => string): string =>
  name === DELETED_NAME ? translate(DELETED_NAME) : name;
