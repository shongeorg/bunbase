import { useEffect, useState } from "react";
import { describeError } from "../../lib/errors";
import { formatDate } from "../../lib/format";
import { listFieldTypes, parseJsonObject, stringifyPretty } from "../../lib/json";
import { Alert } from "../../components/ui/Alert";
import { Badge } from "../../components/ui/Badge";
import { CodeBlock } from "../../components/ui/CodeBlock";
import { CopyButton } from "../../components/ui/CopyButton";
import { JsonEditor } from "../../components/ui/JsonEditor";
import { Modal } from "../../components/ui/Modal";
import { FieldTypeList } from "../../components/ui/TypeBadge";

const SAMPLE_DOCUMENT = `{
  "name": "Alex",
  "email": "alex@example.com",
  "age": 25,
  "active": true
}`;

const DOCUMENT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function DocumentDialog({ open, mode, document, collection, dataClient, onClose, onSaved, onEdit }) {
  const [docId, setDocId] = useState("");
  const [jsonText, setJsonText] = useState(SAMPLE_DOCUMENT);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setSaving(false);
    if (mode === "create") {
      setDocId("");
      setJsonText(SAMPLE_DOCUMENT);
    } else if (document) {
      setDocId(document.id);
      setJsonText(stringifyPretty(document.data));
    }
  }, [open, mode, document]);

  async function handleSave(event) {
    event.preventDefault();
    setError("");
    const parsed = parseJsonObject(jsonText, { label: "Document JSON" });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    const trimmedId = docId.trim();
    if (mode === "create" && trimmedId && !DOCUMENT_ID_RE.test(trimmedId)) {
      setError("Document ID must be 1–128 characters: letters, digits, '_' or '-'.");
      return;
    }
    if (!dataClient) {
      setError("No data-plane client is available. Check the public API key and access mode.");
      return;
    }
    setSaving(true);
    try {
      const docs = dataClient.documents(collection);
      let saved;
      if (mode === "create") {
        saved = await docs.create(
          trimmedId ? { id: trimmedId, data: parsed.value } : { data: parsed.value },
        );
      } else {
        saved = await docs.replace(document.id, parsed.value);
      }
      onSaved?.(saved, mode);
    } catch (err) {
      setError(describeError(err, "Could not save document."));
    } finally {
      setSaving(false);
    }
  }

  const isView = mode === "view";
  const title =
    mode === "create" ? "New document" : mode === "edit" ? "Edit document" : "Document details";

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={title}
      description={
        mode === "create"
          ? `Collection: ${collection}`
          : document
            ? `ID: ${document.id} · Collection: ${collection}`
            : undefined
      }
      size="lg"
      testId="document-dialog"
      footer={
        isView ? (
          <>
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn btn--primary" onClick={() => onEdit?.(document)}>
              Edit document
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="document-form" className="btn btn--primary" disabled={saving}>
              {saving ? "Saving…" : mode === "create" ? "Create document" : "Save changes"}
            </button>
          </>
        )
      }
    >
      {isView && document ? (
        <div className="form-stack">
          <dl className="detail-grid detail-grid--compact">
            <div>
              <dt>Document ID</dt>
              <dd className="mono">{document.id}</dd>
            </div>
            <div>
              <dt>Version</dt>
              <dd>
                <Badge tone="accent">v{document.version}</Badge>
              </dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>{formatDate(document.createdAt)}</dd>
            </div>
            <div>
              <dt>Updated</dt>
              <dd>{formatDate(document.updatedAt)}</dd>
            </div>
          </dl>
          <div>
            <p className="field-label">Fields & types</p>
            <FieldTypeList fields={listFieldTypes(document.data)} />
          </div>
          <CodeBlock
            title="document.data"
            language="json"
            code={stringifyPretty(document.data)}
            actions={<CopyButton value={JSON.stringify(document.data, null, 2)} label="Copy JSON" className="btn btn--ghost btn--xs" />}
          />
        </div>
      ) : (
        <form id="document-form" className="form-stack" onSubmit={handleSave} noValidate>
          {error ? (
            <Alert variant="danger" title="Could not save document">
              {error}
            </Alert>
          ) : null}
          {mode === "create" ? (
            <div className="field">
              <label className="field-label" htmlFor="document-id">
                Document ID <span className="field-optional">(optional)</span>
              </label>
              <input
                id="document-id"
                className="input mono"
                placeholder="auto-generated if empty"
                value={docId}
                onChange={(event) => setDocId(event.target.value)}
                maxLength={128}
                autoComplete="off"
              />
              <p className="field-hint">1–128 chars: letters, digits, “_” or “-”.</p>
            </div>
          ) : null}
          <JsonEditor
            id="document-json"
            label="Document JSON"
            value={jsonText}
            onChange={setJsonText}
            rows={14}
            disabled={saving}
            hint={
              mode === "edit"
                ? "Saving replaces the whole document (PUT) with this JSON object."
                : "Validated in the browser before the request is sent."
            }
          />
        </form>
      )}
    </Modal>
  );
}
