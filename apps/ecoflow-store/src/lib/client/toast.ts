const REGION_ID = "ecoflow-toast-region";

function ensureRegion(): HTMLElement {
  let region = document.getElementById(REGION_ID);
  if (!region) {
    region = document.createElement("div");
    region.id = REGION_ID;
    region.className = "toast-region";
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    document.body.append(region);
  }
  return region;
}

export function showToast(
  message: string,
  options: { type?: "info" | "error"; linkHref?: string; linkText?: string; timeout?: number } = {},
) {
  const region = ensureRegion();
  const toast = document.createElement("div");
  toast.className = `toast${options.type === "error" ? " toast--error" : ""}`;
  const text = document.createElement("span");
  text.textContent = message;
  toast.append(text);
  if (options.linkHref) {
    const link = document.createElement("a");
    link.href = options.linkHref;
    link.textContent = options.linkText ?? "Відкрити";
    toast.append(link);
  }
  region.append(toast);
  const timeout = options.timeout ?? 4200;
  window.setTimeout(() => {
    toast.remove();
  }, timeout);
}
