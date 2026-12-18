import { AuthProvider } from "../features/auth/AuthProvider";
import { WorkspaceProvider } from "../features/workspaces/WorkspaceProvider";

/**
 * Global providers. Project-scoped state is created inside the project route
 * so leaving a project drops its active project-user session from memory.
 */
export function AppProviders({ children }) {
  return (
    <AuthProvider>
      <WorkspaceProvider>{children}</WorkspaceProvider>
    </AuthProvider>
  );
}
