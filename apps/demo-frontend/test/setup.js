import { afterEach, expect } from "bun:test";

// Keep Bun's native network implementations: happy-dom replaces global fetch and
// WebSocket when it registers, which would break live API integration tests.
const nativeFetch = globalThis.fetch;
const nativeWebSocket = globalThis.WebSocket;

import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost:5173/" });

if (nativeFetch) globalThis.fetch = nativeFetch;
if (nativeWebSocket) globalThis.WebSocket = nativeWebSocket;

const matchers = await import("@testing-library/jest-dom/matchers");
expect.extend(matchers.default ?? matchers);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Clean up rendered components between component tests (Testing Library auto-cleanup
// only registers when a global afterEach exists before the module is imported).
const { cleanup } = await import("@testing-library/react");
afterEach(() => {
  cleanup();
});
