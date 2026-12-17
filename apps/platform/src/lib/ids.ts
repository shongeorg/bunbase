const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Generates a prefixed, URL-safe, non-sequential identifier such as `proj_3fk...`. */
export function generateId(prefix: string, length = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (let i = 0; i < length; i++) {
    out += BASE62[bytes[i]! % BASE62.length];
  }
  return `${prefix}_${out}`;
}

export const newAccountId = () => generateId("acc");
export const newWorkspaceId = () => generateId("ws");
export const newProjectId = () => generateId("proj");
export const newApiKeyId = () => generateId("key");
export const newRefreshTokenId = () => generateId("rt");
export const newCollectionId = () => generateId("col");
export const newDocumentId = () => generateId("doc");
export const newProjectUserId = () => generateId("usr");
export const newEventId = () => generateId("evt", 24);
