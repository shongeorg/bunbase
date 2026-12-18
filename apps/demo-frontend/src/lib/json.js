export function jsonType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function stringifyPretty(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function parseJson(text, label = "JSON") {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, error: `${label} cannot be empty.` };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "invalid syntax";
    return { ok: false, error: `${label} is not valid JSON: ${detail}` };
  }
}

export function parseJsonObject(text, { label = "JSON", allowEmpty = false } = {}) {
  if (typeof text !== "string" || text.trim() === "") {
    if (allowEmpty) return { ok: true, value: {} };
    return { ok: false, error: `${label} cannot be empty.` };
  }
  const parsed = parseJson(text, label);
  if (!parsed.ok) return parsed;
  const value = parsed.value;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: `${label} must be a JSON object ({ ... }).` };
  }
  return { ok: true, value };
}

export function parseJsonValue(text, { label = "JSON", allowEmpty = false } = {}) {
  if (typeof text !== "string" || text.trim() === "") {
    if (allowEmpty) return { ok: true, value: undefined };
    return { ok: false, error: `${label} cannot be empty.` };
  }
  return parseJson(text, label);
}

export function previewValue(value, max = 60) {
  let text;
  if (typeof value === "string") text = JSON.stringify(value);
  else if (value === undefined) text = "undefined";
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  text = text ?? "null";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Describes the top-level fields of a JSON object with their runtime types.
 * Used by the Database Explorer to show string/number/boolean/array/object/null badges.
 */
export function listFieldTypes(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.keys(value).map((key) => {
    const fieldValue = value[key];
    return {
      key,
      type: jsonType(fieldValue),
      preview: previewValue(fieldValue),
    };
  });
}

export function summarizeDocumentData(data) {
  const fields = listFieldTypes(data);
  if (fields.length === 0) return "—";
  return fields
    .slice(0, 4)
    .map((field) => `${field.key}: ${field.preview}`)
    .join(" · ");
}
