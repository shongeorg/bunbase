import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { sdk } from "../../services/sdk";
import { useAuth } from "../auth/auth.context";
import { ProjectContext } from "./project.context";

/**
 * Loads the project overview for the current `/app/projects/:projectId` route,
 * keeps the one-time/public key info and holds the active project-user session
 * in memory (never persisted to localStorage/sessionStorage).
 */
export function ProjectProvider({ children }) {
  const { projectId } = useParams();
  const { signOut } = useAuth();
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [userSession, setUserSessionState] = useState(null);

  const loadProject = useCallback(
    async ({ silent = false } = {}) => {
      if (!projectId) return null;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const next = await sdk.projects.get(projectId);
        setProject(next);
        return next;
      } catch (err) {
        if (err?.status === 401) {
          await signOut().catch(() => {});
          return null;
        }
        setError(err);
        if (!silent) setProject(null);
        return null;
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectId, signOut],
  );

  useEffect(() => {
    setProject(null);
    setUserSessionState(null);
    void loadProject();
  }, [projectId, loadProject]);

  const setUserSession = useCallback((session) => setUserSessionState(session), []);
  const clearUserSession = useCallback(() => setUserSessionState(null), []);

  const value = useMemo(
    () => ({
      projectId,
      project,
      loading,
      error,
      refreshProject: () => loadProject({ silent: true }),
      reloadProject: () => loadProject(),
      publicKey: project?.publicKeys?.[0]?.key ?? null,
      userSession,
      setUserSession,
      clearUserSession,
    }),
    [projectId, project, loading, error, loadProject, userSession, setUserSession, clearUserSession],
  );

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}
