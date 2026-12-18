import { useProject } from "./project.context";

/**
 * Lets the console test its own API as the project owner (rules bypass) or with
 * the public key under published Security Rules (as the active project user or anon).
 */
export function AccessModeSelect({ value, onChange, id = "access-mode", disabled = false }) {
  const { userSession } = useProject();
  const userLabel = userSession?.user?.email ? `Project user · ${userSession.user.email}` : "Project user (sign in on Authentication)";
  return (
    <div className="field field--inline">
      <label className="field-label" htmlFor={id}>
        Access mode
      </label>
      <select
        id={id}
        className="select select--sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        title="Owner bypasses Security Rules; public-key modes are evaluated by the published rules"
      >
        <option value="owner">Owner · bypass rules</option>
        <option value="user">{userLabel}</option>
        <option value="anonymous">Anonymous · public key</option>
      </select>
    </div>
  );
}
