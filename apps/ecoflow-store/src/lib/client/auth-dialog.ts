import { errorMessage } from "../format";
import { signIn, signUp } from "./auth";
import { clearSession, getSession, isManager, sessionDisplayName } from "./session";
import { showToast } from "./toast";

let initialized = false;

function getDialog(): HTMLDialogElement | null {
  return document.getElementById("auth-dialog") as HTMLDialogElement | null;
}

function setAuthTab(mode: "signin" | "signup") {
  const dialog = getDialog();
  if (!dialog) return;
  dialog.querySelectorAll<HTMLButtonElement>("[data-auth-tab]").forEach((tab) => {
    const active = tab.dataset.authTab === mode;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  dialog.querySelectorAll<HTMLElement>("[data-auth-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.authPanel !== mode;
  });
  const alert = dialog.querySelector<HTMLElement>("[data-auth-alert]");
  if (alert) alert.hidden = true;
  const firstField = dialog.querySelector<HTMLInputElement>(
    `[data-auth-panel="${mode}"] input`,
  );
  if (dialog.open) window.setTimeout(() => firstField?.focus(), 30);
}

export function openAuthDialog(mode: "signin" | "signup" = "signin") {
  const dialog = getDialog();
  if (!dialog) return;
  setAuthTab(mode);
  if (!dialog.open) dialog.showModal();
}

function updateHeaderAccount() {
  const session = getSession();
  const accountLink = document.querySelector<HTMLAnchorElement>("[data-account-link]");
  const loginButton = document.querySelector<HTMLButtonElement>("[data-login-button]");
  const accountLabel = document.querySelector<HTMLElement>("[data-account-label]");
  if (session) {
    if (loginButton) loginButton.hidden = true;
    if (accountLink) {
      accountLink.hidden = false;
      accountLink.href = isManager() ? "/manager" : "/account";
      accountLink.title = isManager() ? "Панель менеджера" : "Особистий кабінет";
    }
    if (accountLabel) {
      accountLabel.textContent = isManager() ? "Менеджер" : sessionDisplayName(session);
    }
  } else {
    if (loginButton) loginButton.hidden = false;
    if (accountLink) accountLink.hidden = true;
    if (accountLabel) accountLabel.textContent = "";
  }
}

function showAlert(message: string) {
  const dialog = getDialog();
  const alert = dialog?.querySelector<HTMLElement>("[data-auth-alert]");
  if (!alert) return;
  alert.textContent = message;
  alert.hidden = false;
}

function setBusy(form: HTMLFormElement, busy: boolean) {
  const button = form.querySelector<HTMLButtonElement>("button[type='submit']");
  if (!button) return;
  button.disabled = busy;
  if (busy) {
    button.dataset.label = button.textContent ?? "";
    button.textContent = "Зачекайте…";
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
  }
}

export function initAuthUi() {
  if (initialized) return;
  initialized = true;

  const dialog = getDialog();
  if (dialog) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.querySelectorAll<HTMLButtonElement>("[data-auth-close]").forEach((button) => {
      button.addEventListener("click", () => dialog.close());
    });
    dialog.querySelectorAll<HTMLButtonElement>("[data-auth-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        setAuthTab((tab.dataset.authTab as "signin" | "signup") ?? "signin");
      });
      tab.addEventListener("keydown", (event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          const next = tab.dataset.authTab === "signin" ? "signup" : "signin";
          setAuthTab(next);
          dialog.querySelector<HTMLButtonElement>(`[data-auth-tab="${next}"]`)?.focus();
        }
      });
    });

    const signInForm = dialog.querySelector<HTMLFormElement>("#auth-signin-form");
    signInForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!signInForm.reportValidity()) return;
      const formData = new FormData(signInForm);
      const email = String(formData.get("email") ?? "");
      const password = String(formData.get("password") ?? "");
      setBusy(signInForm, true);
      try {
        await signIn(email, password);
        signInForm.reset();
        dialog.close();
        const name = sessionDisplayName(getSession());
        showToast(`Вітаємо, ${name}!`);
        if (!signInForm.dataset.stay && isManager()) {
          // Managers land on the manager workspace from header/login flows.
          if (window.location.pathname === "/") window.location.href = "/manager";
        }
      } catch (error) {
        showAlert(errorMessage(error));
      } finally {
        setBusy(signInForm, false);
      }
    });

    const signUpForm = dialog.querySelector<HTMLFormElement>("#auth-signup-form");
    signUpForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!signUpForm.reportValidity()) return;
      const formData = new FormData(signUpForm);
      const email = String(formData.get("email") ?? "");
      const password = String(formData.get("password") ?? "");
      const displayName = String(formData.get("displayName") ?? "").trim();
      const phone = String(formData.get("phone") ?? "").trim();
      setBusy(signUpForm, true);
      try {
        await signUp({
          email,
          password,
          data: {
            displayName: displayName || email.split("@")[0],
            ...(phone ? { phone } : {}),
          },
        });
        signUpForm.reset();
        dialog.close();
        showToast("Акаунт створено. Вітаємо в EcoFlow Store!");
      } catch (error) {
        showAlert(errorMessage(error));
      } finally {
        setBusy(signUpForm, false);
      }
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const opener = target.closest<HTMLElement>("[data-auth-open]");
    if (opener) {
      event.preventDefault();
      openAuthDialog((opener.dataset.authOpen as "signin" | "signup") ?? "signin");
      return;
    }

    const signout = target.closest<HTMLElement>("[data-signout]");
    if (signout) {
      event.preventDefault();
      clearSession();
      showToast("Ви вийшли з акаунта");
      if (window.location.pathname !== "/") window.location.href = "/";
    }
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.matches("[data-auth-tab]") && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      // handled per-tab above
    }
  });

  window.addEventListener("ecoflow:auth", updateHeaderAccount);
  updateHeaderAccount();
}
