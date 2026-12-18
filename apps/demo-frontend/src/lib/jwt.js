function decodeBase64Url(part) {
  const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Decodes a JWT for display/inspection only. This does not verify the signature —
 * token validation always happens on the BunBase server.
 */
export function decodeJwt(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return {
      header: JSON.parse(decodeBase64Url(parts[0])),
      payload: JSON.parse(decodeBase64Url(parts[1])),
      signature: parts[2],
    };
  } catch {
    return null;
  }
}

export function getJwtExpiry(token) {
  const decoded = decodeJwt(token);
  const exp = decoded?.payload?.exp;
  return typeof exp === "number" ? exp * 1000 : null;
}

export function isJwtExpired(token, now = Date.now()) {
  const expiry = getJwtExpiry(token);
  if (expiry === null) return true;
  return expiry <= now;
}

export function formatRemainingTime(expiresAtMs, now = Date.now()) {
  if (expiresAtMs === null || expiresAtMs === undefined) return "unknown";
  const diff = Math.max(0, expiresAtMs - now);
  const totalSeconds = Math.floor(diff / 1000);
  if (totalSeconds <= 0) return "expired";
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
  }
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}
