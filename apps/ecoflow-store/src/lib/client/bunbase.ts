import { createClient } from "@bunbase/sdk";
import { CLIENT_API_URL, PROJECT_ID, PUBLIC_KEY } from "../config";
import { getAccessToken } from "./session";

export const sdk = createClient({ baseUrl: CLIENT_API_URL, credentials: "omit" });

/** Browser project client: public key + the project-user JWT from session storage. */
export const project = sdk.project(PROJECT_ID, {
  apiKey: PUBLIC_KEY,
  token: () => getAccessToken(),
});

export function openRealtime(options: { reconnect?: boolean } = {}) {
  return project.realtime.ws({
    token: () => getAccessToken(),
    reconnect: options.reconnect ?? true,
  });
}
