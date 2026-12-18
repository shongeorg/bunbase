import { project } from "./bunbase";
import { clearSession, setSession } from "./session";
import type { ProjectUserSession } from "@bunbase/sdk";

function persistSession(session: ProjectUserSession) {
  setSession({
    accessToken: session.accessToken,
    expiresIn: session.expiresIn,
    user: {
      id: session.user.id,
      email: session.user.email,
      data: session.user.data ?? {},
    },
  });
  return session;
}

export async function signIn(email: string, password: string): Promise<ProjectUserSession> {
  const session = await project.auth.signIn({ email: email.trim(), password });
  return persistSession(session);
}

export async function signUp(input: {
  email: string;
  password: string;
  data?: Record<string, unknown>;
}): Promise<ProjectUserSession> {
  const session = await project.auth.signUp({
    email: input.email.trim(),
    password: input.password,
    data: input.data,
  });
  return persistSession(session);
}

export function signOut() {
  clearSession();
}
