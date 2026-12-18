import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useProject } from "../features/projects/project.context";
import { AccessModeSelect } from "../features/projects/AccessModeSelect";
import { DocumentDialog } from "../features/database/DocumentDialog";
import { sdk, createProjectClient } from "../services/sdk";
import { describeError } from "../lib/errors";
import { formatDateShort, formatRelativeTime } from "../lib/format";
import { listFieldTypes, parseJsonObject, summarizeDocumentData } from "../lib/json";
import { PageHeader } from "../components/ui/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { EmptyState } from "../components/ui/EmptyState";
import { Icon } from "../components/ui/Icon";
import { Modal } from "../components/ui/Modal";
import { LoadingState, Spinner } from "../components/ui/Spinner";
import { TypeBadge } from "../components/ui/TypeBadge";

const COLLECTION_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

function summarizeDocumentDataSafe(data) {
  try {
    return summarizeDocumentData(data);
  } catch {
    return "—";
  }
}

function documentDataTypes(data) {
  try {
    return [...new Set(listFieldTypes(data).map((field) => field.type))];
  } catch {
    return [];
  }
}

export function DatabaseExplorerPage() {
  const { projectId, publicKey, userSession, refreshProject } = useProject();

  const [collections, setCollections] = useState([]);
  const [collectionsLoading, setCollectionsLoading] = useState(true);
  const [collectionsError, setCollectionsError] = useState("");
  const [selectedCollection, setSelectedCollection] = useState(null);

  const [accessMode, setAccessMode] = useState("owner");
  const [limit, setLimit] = useState(10);
  const [order, setOrder] = useState("desc");
  const [search, setSearch] = useState("");
  const [whereText, setWhereText] = useState("");
  const [appliedWhere, setAppliedWhere] = useState(null);
  const [whereError, setWhereError] = useState("");
  const [cursor, setCursor] = useState(null);
  const [cursorHistory, setCursorHistory] = useState([]);

  const [docsState, setDocsState] = useState({
    loading: false,
    documents: [],
    nextCursor: null,
    error: null,
  });
  const docsSeq = useRef(0);

  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [collectionName, setCollectionName] = useState("");
  const [collectionFormError, setCollectionFormError] = useState("");
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [deleteCollectionTarget, setDeleteCollectionTarget] = useState(null);
  const [deletingCollection, setDeletingCollection] = useState(false);
  const [deleteCollectionError, setDeleteCollectionError] = useState("");

  const [docDialog, setDocDialog] = useState({ open: false, mode: "create", document: null });
  const [deleteDocTarget, setDeleteDocTarget] = useState(null);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [deleteDocError, setDeleteDocError] = useState("");
  const [notice, setNotice] = useState("");

  const resetPagingAndFilters = useCallback(() => {
    setCursor(null);
    setCursorHistory([]);
    setSearch("");
    setWhereText("");
    setAppliedWhere(null);
    setWhereError("");
  }, []);

  function chooseCollection(name) {
    setSelectedCollection(name);
    resetPagingAndFilters();
  }

  const dataClient = useMemo(() => {
    if (!publicKey) return null;
    if (accessMode === "owner") {
      return createProjectClient(projectId, publicKey, () => sdk.getAccessToken());
    }
    if (accessMode === "user") {
      if (!userSession?.accessToken) return null;
      return createProjectClient(projectId, publicKey, () => userSession.accessToken);
    }
    return createProjectClient(projectId, publicKey, undefined);
  }, [projectId, publicKey, accessMode, userSession]);

  const loadCollections = useCallback(
    async (preferredName) => {
      setCollectionsLoading(true);
      setCollectionsError("");
      try {
        const list = await sdk.collections.list(projectId);
        setCollections(list);
        setSelectedCollection((current) => {
          const desired = preferredName ?? current;
          if (desired && list.some((item) => item.name === desired)) return desired;
          return list[0]?.name ?? null;
        });
        return list;
      } catch (err) {
        setCollectionsError(describeError(err, "Could not load collections."));
        return [];
      } finally {
        setCollectionsLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  const loadDocuments = useCallback(async () => {
    if (!selectedCollection || !dataClient) {
      docsSeq.current += 1;
      setDocsState({ loading: false, documents: [], nextCursor: null, error: null });
      return;
    }
    const seq = ++docsSeq.current;
    setDocsState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await dataClient.documents(selectedCollection).list({
        limit,
        order,
        ...(cursor ? { cursor } : {}),
        ...(appliedWhere ? { where: appliedWhere } : {}),
      });
      if (seq !== docsSeq.current) return;
      setDocsState({
        loading: false,
        documents: result.documents ?? [],
        nextCursor: result.nextCursor ?? null,
        error: null,
      });
    } catch (err) {
      if (seq !== docsSeq.current) return;
      setDocsState({
        loading: false,
        documents: [],
        nextCursor: null,
        error: {
          message: describeError(err, "Could not load documents."),
          status: err?.status ?? null,
          code: err?.code ?? null,
        },
      });
    }
  }, [selectedCollection, dataClient, limit, order, cursor, appliedWhere]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const visibleDocuments = useMemo(() => {
    const query = search.trim().toLowerCase();
    const documents = docsState.documents ?? [];
    if (!query) return documents;
    return documents.filter((doc) => {
      if (String(doc.id).toLowerCase().includes(query)) return true;
      try {
        return JSON.stringify(doc.data ?? {}).toLowerCase().includes(query);
      } catch {
        return false;
      }
    });
  }, [docsState.documents, search]);

  const accessNeedsUser = accessMode === "user" && !userSession;

  async function handleRefresh() {
    setNotice("");
    await Promise.all([loadCollections(selectedCollection), loadDocuments(), refreshProject()]);
  }

  function applyWhereFilter(event) {
    event.preventDefault();
    setNotice("");
    if (whereText.trim() === "") {
      setWhereError("");
      setAppliedWhere(null);
      setCursor(null);
      setCursorHistory([]);
      return;
    }
    const parsed = parseJsonObject(whereText, { label: "Where filter" });
    if (!parsed.ok) {
      setWhereError(parsed.error);
      return;
    }
    setWhereError("");
    setAppliedWhere(parsed.value);
    setCursor(null);
    setCursorHistory([]);
  }

  function clearWhereFilter() {
    setWhereText("");
    setWhereError("");
    setAppliedWhere(null);
    setCursor(null);
    setCursorHistory([]);
  }

  function openCreateCollection() {
    setCollectionName("");
    setCollectionFormError("");
    setCollectionModalOpen(true);
  }

  async function handleCreateCollection(event) {
    event.preventDefault();
    setCollectionFormError("");
    const name = collectionName.trim();
    if (!COLLECTION_NAME_RE.test(name)) {
      setCollectionFormError("Collection name must start with a letter and contain only letters, digits, '_' or '-' (max 64 chars).");
      return;
    }
    setCreatingCollection(true);
    try {
      const created = await sdk.collections.create(projectId, name);
      setCollections((prev) => {
        const next = prev.filter((item) => item.name !== created.name);
        return [...next, created].sort((a, b) => a.name.localeCompare(b.name));
      });
      chooseCollection(created.name);
      setCollectionModalOpen(false);
      setCollectionName("");
      setNotice(`Collection “${created.name}” created.`);
      void refreshProject();
    } catch (err) {
      setCollectionFormError(describeError(err, "Could not create collection."));
    } finally {
      setCreatingCollection(false);
    }
  }

  async function confirmDeleteCollection() {
    if (!deleteCollectionTarget) return;
    setDeletingCollection(true);
    setDeleteCollectionError("");
    try {
      await sdk.collections.delete(projectId, deleteCollectionTarget.name);
      const next = collections.filter((item) => item.name !== deleteCollectionTarget.name);
      setCollections(next);
      if (selectedCollection === deleteCollectionTarget.name) {
        chooseCollection(next[0]?.name ?? null);
      }
      setNotice(`Collection “${deleteCollectionTarget.name}” deleted.`);
      setDeleteCollectionTarget(null);
      void refreshProject();
    } catch (err) {
      setDeleteCollectionError(describeError(err, "Could not delete collection."));
    } finally {
      setDeletingCollection(false);
    }
  }

  function handleDocSaved(saved, mode) {
    setDocDialog({ open: false, mode: "create", document: null });
    setNotice(
      `${mode === "create" ? "Created" : "Updated"} document “${saved.id}” (v${saved.version}).`,
    );
    void loadDocuments();
    void refreshProject();
  }

  async function confirmDeleteDocument() {
    if (!deleteDocTarget || !dataClient || !selectedCollection) return;
    setDeletingDoc(true);
    setDeleteDocError("");
    try {
      await dataClient.documents(selectedCollection).delete(deleteDocTarget.id);
      setNotice(`Deleted document “${deleteDocTarget.id}”.`);
      setDeleteDocTarget(null);
      void loadDocuments();
      void refreshProject();
    } catch (err) {
      setDeleteDocError(describeError(err, "Could not delete document."));
    } finally {
      setDeletingDoc(false);
    }
  }

  function nextPage() {
    if (!docsState.nextCursor) return;
    setCursorHistory((prev) => [...prev, cursor]);
    setCursor(docsState.nextCursor);
  }

  function previousPage() {
    if (cursorHistory.length === 0) return;
    const history = [...cursorHistory];
    const previous = history.pop() ?? null;
    setCursorHistory(history);
    setCursor(previous);
  }

  const pageNumber = cursorHistory.length + 1;
  const docsLoading = docsState.loading;
  const hasDocs = (docsState.documents?.length ?? 0) > 0;
  const canWriteData = Boolean(dataClient) && Boolean(selectedCollection);

  return (
    <div className="page-stack">
      <PageHeader
        eyebrow="Database"
        title="Database Explorer"
        description="Manage collections and JSON documents. Every operation goes through the BunBase API under the selected access mode."
        actions={
          <button type="button" className="btn btn--secondary" onClick={handleRefresh} disabled={docsLoading && collectionsLoading}>
            {docsLoading ? <Spinner size={15} /> : <Icon name="refresh" size={15} />}
            Refresh
          </button>
        }
      />

      {!publicKey ? (
        <Alert variant="warning" title="No active public API key">
          Data-plane requests need a public API key. Create one on the{" "}
          <Link to={`/app/projects/${projectId}/api-keys`} className="text-link">
            API Keys
          </Link>{" "}
          page.
        </Alert>
      ) : null}

      {notice ? (
        <Alert variant="success" onDismiss={() => setNotice("")}>
          {notice}
        </Alert>
      ) : null}

      <div className="explorer-layout">
        <aside className="card panel collections-panel" aria-label="Collections">
          <header className="panel__header">
            <div>
              <h2>Collections</h2>
              <p className="muted small">{collections.length} total</p>
            </div>
            <button type="button" className="btn btn--primary btn--xs" onClick={openCreateCollection}>
              <Icon name="plus" size={14} />
              New
            </button>
          </header>

          {collectionsError ? (
            <Alert variant="danger">
              {collectionsError}
              <button
                type="button"
                className="btn btn--ghost btn--xs alert__inline-action"
                onClick={() => loadCollections()}
              >
                Retry
              </button>
            </Alert>
          ) : null}

          {collectionsLoading && collections.length === 0 ? (
            <LoadingState label="Loading collections…" compact />
          ) : collections.length === 0 ? (
            <EmptyState
              compact
              icon="database"
              title="No collections"
              description="Create a collection to start adding documents."
              action={
                <button type="button" className="btn btn--primary btn--sm" onClick={openCreateCollection}>
                  <Icon name="plus" size={14} />
                  Create collection
                </button>
              }
            />
          ) : (
            <ul className="collection-list">
              {collections.map((collection) => {
                const active = collection.name === selectedCollection;
                return (
                  <li key={collection.id ?? collection.name} className={`collection-item ${active ? "is-active" : ""}`.trim()}>
                    <button
                      type="button"
                      className="collection-item__select"
                      onClick={() => chooseCollection(collection.name)}
                      aria-pressed={active}
                      title={`Created ${formatDateShort(collection.createdAt)}`}
                    >
                      <Icon name="database" size={15} />
                      <span className="mono">{collection.name}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger collection-item__delete"
                      aria-label={`Delete collection ${collection.name}`}
                      title="Delete collection"
                      onClick={() => {
                        setDeleteCollectionError("");
                        setDeleteCollectionTarget(collection);
                      }}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <section className="card panel documents-panel" aria-label="Documents">
          <header className="panel__header documents-panel__header">
            <div>
              <h2>
                {selectedCollection ? (
                  <>
                    <span className="mono">{selectedCollection}</span> documents
                  </>
                ) : (
                  "Documents"
                )}
              </h2>
              <p className="muted small">
                {selectedCollection
                  ? `${hasDocs ? docsState.documents.length : 0} loaded on page ${pageNumber} · public key + selected access mode`
                  : "Select or create a collection to browse documents."}
              </p>
            </div>
            <div className="documents-panel__actions">
              <AccessModeSelect value={accessMode} onChange={setAccessMode} id="database-access-mode" />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setDocDialog({ open: true, mode: "create", document: null })}
                disabled={!canWriteData || accessNeedsUser}
              >
                <Icon name="plus" size={15} />
                New document
              </button>
            </div>
          </header>

          {accessNeedsUser ? (
            <Alert variant="warning" title="Project user token required">
              Access mode “Project user” needs an active project-user session. Sign in on the{" "}
              <Link to={`/app/projects/${projectId}/auth`} className="text-link">
                Authentication
              </Link>{" "}
              page, or switch to Owner / Anonymous.
            </Alert>
          ) : null}

          {selectedCollection && dataClient && accessMode !== "owner" ? (
            <Alert variant="info">
              Requests are sent with the public key and evaluated by the <strong>published</strong> Security Rules as{" "}
              {accessMode === "user" ? (
                <>
                  project user <code>{userSession.user.email}</code>
                </>
              ) : (
                "an anonymous client"
              )}
              .
            </Alert>
          ) : null}

          {!selectedCollection ? (
            <EmptyState
              icon="database"
              title="Choose a collection"
              description="Collections listed on the left hold your JSON documents. Create one to get started."
              action={
                <button type="button" className="btn btn--primary btn--sm" onClick={openCreateCollection}>
                  <Icon name="plus" size={15} />
                  New collection
                </button>
              }
            />
          ) : accessNeedsUser ? null : (
            <>
              <form className="filter-bar" onSubmit={applyWhereFilter} noValidate>
                <div className="field field--grow">
                  <label className="field-label" htmlFor="doc-search">
                    Search loaded documents
                  </label>
                  <div className="input-with-icon">
                    <Icon name="search" size={15} />
                    <input
                      id="doc-search"
                      className="input input--sm"
                      placeholder="Search id or field value…"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </div>
                </div>
                <div className="field field--grow field--where">
                  <label className="field-label" htmlFor="doc-where">
                    Where filter (JSON equality)
                  </label>
                  <div className="filter-bar__where">
                    <input
                      id="doc-where"
                      className={`input input--sm mono ${whereError ? "input--invalid" : ""}`.trim()}
                      placeholder='{"active": true}'
                      value={whereText}
                      onChange={(event) => {
                        setWhereText(event.target.value);
                        if (whereError) setWhereError("");
                      }}
                      aria-invalid={whereError ? "true" : undefined}
                    />
                    <button type="submit" className="btn btn--secondary btn--sm">
                      Apply
                    </button>
                    {appliedWhere || whereText ? (
                      <button type="button" className="btn btn--ghost btn--sm" onClick={clearWhereFilter}>
                        Clear
                      </button>
                    ) : null}
                  </div>
                  {whereError ? (
                    <p className="field-error" role="alert">
                      {whereError}
                    </p>
                  ) : (
                    <p className="field-hint">Server-side JSONB containment filter.</p>
                  )}
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="doc-sort">
                    Sort
                  </label>
                  <select
                    id="doc-sort"
                    className="select select--sm"
                    value={order}
                    onChange={(event) => {
                      setOrder(event.target.value);
                      setCursor(null);
                      setCursorHistory([]);
                    }}
                  >
                    <option value="desc">Newest first</option>
                    <option value="asc">Oldest first</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="doc-limit">
                    Per page
                  </label>
                  <select
                    id="doc-limit"
                    className="select select--sm"
                    value={limit}
                    onChange={(event) => {
                      setLimit(Number(event.target.value));
                      setCursor(null);
                      setCursorHistory([]);
                    }}
                  >
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </form>

              {appliedWhere ? (
                <p className="filter-summary">
                  <Badge tone="accent">where</Badge>
                  <code className="mono">{JSON.stringify(appliedWhere)}</code>
                </p>
              ) : null}

              {docsState.error ? (
                <div data-testid="documents-error">
                  <Alert variant="danger" title={`API error${docsState.error.status ? ` · HTTP ${docsState.error.status}` : ""}`}>
                    {docsState.error.message}
                    {docsState.error.code ? (
                      <>
                        {" "}
                        <code className="error-code">{docsState.error.code}</code>
                      </>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn--ghost btn--xs alert__inline-action"
                      onClick={() => loadDocuments()}
                    >
                      Retry
                    </button>
                  </Alert>
                </div>
              ) : null}

              {docsLoading && !hasDocs && !docsState.error ? (
                <LoadingState label="Loading documents…" compact />
              ) : !docsState.error && visibleDocuments.length === 0 ? (
                <EmptyState
                  icon="layers"
                  title={hasDocs ? "No documents match your search" : "No documents yet"}
                  description={
                    hasDocs
                      ? "Search only filters the documents loaded on this page. Clear it to see all of them."
                      : `Create the first document in “${selectedCollection}” with the JSON editor.`
                  }
                  action={
                    hasDocs ? (
                      <button type="button" className="btn btn--secondary btn--sm" onClick={() => setSearch("")}>
                        Clear search
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        onClick={() => setDocDialog({ open: true, mode: "create", document: null })}
                      >
                        <Icon name="plus" size={15} />
                        New document
                      </button>
                    )
                  }
                />
              ) : !docsState.error ? (
                <div className="table-wrap">
                  <table className="data-table documents-table">
                    <thead>
                      <tr>
                        <th>Document ID</th>
                        <th>Fields & types</th>
                        <th>Version</th>
                        <th>Updated</th>
                        <th className="cell-actions">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleDocuments.map((doc) => (
                        <tr key={doc.id}>
                          <td>
                            <span className="mono doc-id">{doc.id}</span>
                          </td>
                          <td>
                            <div className="doc-summary">{summarizeDocumentDataSafe(doc.data)}</div>
                            <div className="type-row">
                              {documentDataTypes(doc.data).map((type) => (
                                <TypeBadge key={type} type={type} />
                              ))}
                            </div>
                          </td>
                          <td>
                            <Badge tone="accent">v{doc.version}</Badge>
                          </td>
                          <td title={formatDateShort(doc.updatedAt)}>
                            <span className="nowrap">{formatRelativeTime(doc.updatedAt)}</span>
                          </td>
                          <td className="cell-actions">
                            <div className="row-actions">
                              <button
                                type="button"
                                className="icon-btn"
                                title="View document"
                                aria-label={`View document ${doc.id}`}
                                onClick={() => setDocDialog({ open: true, mode: "view", document: doc })}
                              >
                                <Icon name="eye" size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title="Edit document"
                                aria-label={`Edit document ${doc.id}`}
                                onClick={() => setDocDialog({ open: true, mode: "edit", document: doc })}
                                disabled={accessNeedsUser}
                              >
                                <Icon name="edit" size={15} />
                              </button>
                              <button
                                type="button"
                                className="icon-btn icon-btn--danger"
                                title="Delete document"
                                aria-label={`Delete document ${doc.id}`}
                                onClick={() => {
                                  setDeleteDocError("");
                                  setDeleteDocTarget(doc);
                                }}
                                disabled={accessNeedsUser}
                              >
                                <Icon name="trash" size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <footer className="pagination">
                <span className="muted small">
                  Page {pageNumber} · {docsState.documents.length} document{docsState.documents.length === 1 ? "" : "s"} loaded
                </span>
                <div className="pagination__controls">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={previousPage}
                    disabled={cursorHistory.length === 0 || docsLoading}
                  >
                    <Icon name="chevronLeft" size={14} />
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={nextPage}
                    disabled={!docsState.nextCursor || docsLoading}
                  >
                    Next
                    <Icon name="chevronRight" size={14} />
                  </button>
                </div>
              </footer>
            </>
          )}
        </section>
      </div>

      {/* Create collection */}
      <Modal
        open={collectionModalOpen}
        onClose={() => !creatingCollection && setCollectionModalOpen(false)}
        title="Create collection"
        description="Collections group documents within this project."
        size="sm"
        footer={
          <>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setCollectionModalOpen(false)}
              disabled={creatingCollection}
            >
              Cancel
            </button>
            <button type="submit" form="create-collection-form" className="btn btn--primary" disabled={creatingCollection}>
              {creatingCollection ? "Creating…" : "Create collection"}
            </button>
          </>
        }
      >
        <form id="create-collection-form" className="form-stack" onSubmit={handleCreateCollection}>
          {collectionFormError ? <Alert variant="danger">{collectionFormError}</Alert> : null}
          <div className="field">
            <label className="field-label" htmlFor="collection-name">
              Collection name
            </label>
            <input
              id="collection-name"
              className="input mono"
              placeholder="posts"
              value={collectionName}
              onChange={(event) => setCollectionName(event.target.value)}
              maxLength={64}
              autoFocus
              required
            />
            <p className="field-hint">Must start with a letter: letters, digits, “_” or “-”, up to 64 chars.</p>
          </div>
        </form>
      </Modal>

      <DocumentDialog
        open={docDialog.open}
        mode={docDialog.mode}
        document={docDialog.document}
        collection={selectedCollection}
        dataClient={dataClient}
        onClose={() => setDocDialog({ open: false, mode: "create", document: null })}
        onSaved={handleDocSaved}
        onEdit={(doc) => setDocDialog({ open: true, mode: "edit", document: doc })}
      />

      <ConfirmDialog
        open={Boolean(deleteCollectionTarget)}
        onClose={() => !deletingCollection && setDeleteCollectionTarget(null)}
        onConfirm={confirmDeleteCollection}
        title="Delete collection?"
        description={
          deleteCollectionTarget
            ? `Collection “${deleteCollectionTarget.name}” and all documents inside it will be permanently deleted.`
            : undefined
        }
        confirmLabel={deletingCollection ? "Deleting…" : "Delete collection"}
        busy={deletingCollection}
        error={deleteCollectionError}
      />

      <ConfirmDialog
        open={Boolean(deleteDocTarget)}
        onClose={() => !deletingDoc && setDeleteDocTarget(null)}
        onConfirm={confirmDeleteDocument}
        title="Delete document?"
        description={
          deleteDocTarget
            ? `Document “${deleteDocTarget.id}” in “${selectedCollection}” will be permanently deleted.`
            : undefined
        }
        confirmLabel={deletingDoc ? "Deleting…" : "Delete document"}
        busy={deletingDoc}
        error={deleteDocError}
      />
    </div>
  );
}
