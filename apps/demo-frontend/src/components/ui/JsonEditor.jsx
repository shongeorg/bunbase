import { useId, useMemo } from "react";
import { listFieldTypes, parseJsonObject } from "../../lib/json";
import { FieldTypeList } from "./TypeBadge";

/**
 * JSON editor with live validation and field-type badges. Empty input is treated
 * as `{}` while typing (matching the optional document data helper).
 */
export function JsonEditor({
  value,
  onChange,
  label = "JSON",
  id,
  rows = 12,
  placeholder,
  hint,
  showTypes = true,
  disabled = false,
  minHeight,
}) {
  const generatedId = useId();
  const textareaId = id ?? generatedId;
  const hintId = hint ? `${textareaId}-hint` : undefined;
  const errorId = `${textareaId}-error`;

  const parsed = useMemo(() => {
    if (typeof value !== "string" || value.trim() === "") {
      return { ok: true, value: {}, fields: [] };
    }
    const result = parseJsonObject(value, { label });
    if (!result.ok) return { ok: false, error: result.error, fields: [] };
    return { ok: true, value: result.value, fields: listFieldTypes(result.value) };
  }, [value, label]);

  const error = !parsed.ok && value.trim() !== "" ? parsed.error : null;

  return (
    <div className="json-editor">
      <label className="field-label" htmlFor={textareaId}>
        {label}
      </label>
      <textarea
        id={textareaId}
        className={`textarea textarea--code ${error ? "textarea--invalid" : ""}`.trim()}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        placeholder={placeholder}
        spellCheck="false"
        autoCapitalize="off"
        autoCorrect="off"
        disabled={disabled}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={[error ? errorId : null, hintId].filter(Boolean).join(" ") || undefined}
        style={minHeight ? { minHeight } : undefined}
      />
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          {error}
        </p>
      ) : (
        <p className="field-hint" id={error ? undefined : hintId}>
          {hint ?? (value.trim() === "" ? "Empty object {} will be used." : "Valid JSON object.")}
        </p>
      )}
      {showTypes && parsed.ok ? (
        <div className="json-editor__types">
          <p className="json-editor__types-label">Detected types</p>
          <FieldTypeList fields={parsed.fields} emptyLabel="No fields yet — add a key to see its type." />
        </div>
      ) : null}
    </div>
  );
}
