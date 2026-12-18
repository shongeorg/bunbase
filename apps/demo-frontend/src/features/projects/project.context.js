import { createContext, useContext } from "react";

export const ProjectContext = createContext(null);

export function useProject() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error("useProject must be used inside a project route");
  return value;
}

export function useOptionalProject() {
  return useContext(ProjectContext);
}
