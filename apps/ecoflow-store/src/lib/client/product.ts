function initProductQty() {
  const input = document.getElementById("product-qty") as HTMLInputElement | null;
  if (!input) return;
  const clamp = () => {
    const min = Math.max(1, Number(input.min) || 1);
    const max = Math.max(min, Number(input.max) || 99);
    const value = Math.floor(Number(input.value) || min);
    input.value = String(Math.min(max, Math.max(min, value)));
  };
  document.querySelector("[data-qty-dec]")?.addEventListener("click", () => {
    input.value = String((Number(input.value) || 1) - 1);
    clamp();
  });
  document.querySelector("[data-qty-inc]")?.addEventListener("click", () => {
    input.value = String((Number(input.value) || 1) + 1);
    clamp();
  });
  input.addEventListener("change", clamp);
  input.addEventListener("blur", clamp);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initProductQty);
  else initProductQty();
}
