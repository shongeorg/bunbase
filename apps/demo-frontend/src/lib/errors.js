export function getErrorMessage(error, fallback = "Something went wrong.") {
  if (!error) return fallback;
  if (typeof error === "string") return error;
  if (typeof error.message === "string" && error.message.length > 0) return error.message;
  return fallback;
}

export function getErrorDetails(error) {
  const details = error?.details;
  if (details === null || details === undefined) return "";
  if (typeof details === "string") return details;
  try {
    return JSON.stringify(details, null, 2);
  } catch {
    return String(details);
  }
}

export function isAuthError(error) {
  return error?.status === 401 || error?.status === 403;
}

export function describeError(error, fallback = "Something went wrong.") {
  const message = getErrorMessage(error, fallback);
  if (error?.code && !message.includes(error.code)) return `${message} (${error.code})`;
  return message;
}
