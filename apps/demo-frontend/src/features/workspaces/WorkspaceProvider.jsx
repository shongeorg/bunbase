import { useCallback, useEffect, useMemo, useState } from "react";
import { sdk } from "../../services/sdk";
import { getErrorMessage } from "../../lib/errors";
import { useAuth } from "../auth/auth.context";
import { WorkspaceContext } from "./workspace.context";

const WORKSPACE_STORAGE_KEY = "bunbase.workspaceId";

function readStoredWorkspaceId() {
  try {
    return window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeWorkspaceId(id) {
  try {
    if (id) window.localStorage.setItem(WORKSPACE_STORAGE_KEY, id);
    else window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore storage failures (private mode).
  }
}

export function WorkspaceProvider({ children }) {
  const { status, isAuthenticated, signOut } = useAuth();
  const [workspaces, setWorkspaces] = useState([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(() => readStoredWorkspaceId());
  const [projects, setProjects] = useState([]);
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [error, setError] = useState(null);

  const handleAuthFailure = useCallback(
    async (err) => {
      if (err?.status === 401) {
        await signOut().catch(() => {});
        return true;
      }
      return false;
    },
    [signOut],
  );

  const loadWorkspaces = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingWorkspaces(true);
    setError(null);
    try {
      const list = await sdk.workspaces.list();
      setWorkspaces(list);
      const stored = readStoredWorkspaceId();
      const next =
        list.find((workspace) => workspace.id === stored) ?? list[0] ?? null;
      setSelectedWorkspaceId(next?.id ?? null);
      storeWorkspaceId(next?.id ?? null);
    } catch (err) {
      if (!(await handleAuthFailure(err))) {
        setError(getErrorMessage(err, "Failed to load workspaces."));
      }
    } finally {
      setLoadingWorkspaces(false);
    }
  }, [isAuthenticated, handleAuthFailure]);

  useEffect(() => {
    if (!isAuthenticated) {
      setWorkspaces([]);
      setProjects([]);
      setSelectedWorkspaceId(null);
      setError(null);
      setLoadingWorkspaces(false);
      setLoadingProjects(false);
      return;
    }
    void loadWorkspaces();
  }, [isAuthenticated, status, loadWorkspaces]);

  const loadProjects = useCallback(
    async (workspaceId) => {
      if (!workspaceId || !isAuthenticated) {
        setProjects([]);
        return [];
      }
      setLoadingProjects(true);
      setError(null);
      try {
        const list = await sdk.projects.list(workspaceId);
        setProjects(list);
        return list;
      } catch (err) {
        if (!(await handleAuthFailure(err))) {
          setError(getErrorMessage(err, "Failed to load projects."));
        }
        return [];
      } finally {
        setLoadingProjects(false);
      }
    },
    [isAuthenticated, handleAuthFailure],
  );

  useEffect(() => {
    if (!selectedWorkspaceId || !isAuthenticated) {
      setProjects([]);
      return;
    }
    void loadProjects(selectedWorkspaceId);
  }, [selectedWorkspaceId, isAuthenticated, loadProjects]);

  const selectWorkspace = useCallback((id) => {
    setSelectedWorkspaceId(id);
    storeWorkspaceId(id);
  }, []);

  const createWorkspace = useCallback(async (name) => {
    const workspace = await sdk.workspaces.create({ name });
    setWorkspaces((prev) => [...prev, workspace]);
    setSelectedWorkspaceId(workspace.id);
    storeWorkspaceId(workspace.id);
    setProjects([]);
    return workspace;
  }, []);

  const createProject = useCallback(
    async (name) => {
      if (!selectedWorkspaceId) throw new Error("Select or create a workspace first.");
      const created = await sdk.projects.create(selectedWorkspaceId, { name });
      setProjects((prev) => [...prev, created.project]);
      return created;
    },
    [selectedWorkspaceId],
  );

  const deleteProject = useCallback(async (projectId) => {
    await sdk.projects.delete(projectId);
    setProjects((prev) => prev.filter((project) => project.id !== projectId));
  }, []);

  const selectedWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? null,
    [workspaces, selectedWorkspaceId],
  );

  const value = useMemo(
    () => ({
      workspaces,
      selectedWorkspace,
      selectedWorkspaceId,
      projects,
      loadingWorkspaces,
      loadingProjects,
      error,
      clearError: () => setError(null),
      loadWorkspaces,
      refreshProjects: () => loadProjects(selectedWorkspaceId),
      selectWorkspace,
      createWorkspace,
      createProject,
      deleteProject,
    }),
    [
      workspaces,
      selectedWorkspace,
      selectedWorkspaceId,
      projects,
      loadingWorkspaces,
      loadingProjects,
      error,
      loadWorkspaces,
      loadProjects,
      selectWorkspace,
      createWorkspace,
      createProject,
      deleteProject,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
