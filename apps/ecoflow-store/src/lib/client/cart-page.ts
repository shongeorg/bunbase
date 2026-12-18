import { assetUrl } from "../config";
import { escapeHtml, formatUAH } from "../format";
import {
  cartCount,
  cartSubtotal,
  getCart,
  initCartBadges,
  removeFromCart,
  updateQty,
} from "./cart";
import {
  clearAppliedPromoCode,
  getAppliedPromoCode,
  setAppliedPromoCode,
  validatePromoCode,
} from "./promo";
import { showToast } from "./toast";

function initCartPage() {
  const itemsEl = document.getElementById("cart-items");
  const layout = document.getElementById("cart-layout");
  if (!itemsEl || !layout) return;
  const itemsRoot = itemsEl;

  const loadingEl = document.getElementById("cart-loading");
  const emptyEl = document.getElementById("cart-empty");
  const summaryEl = document.getElementById("cart-summary");
  const summaryCountEl = document.getElementById("cart-summary-count");
  const subtotalEl = document.getElementById("cart-subtotal");
  const discountRow = document.getElementById("cart-discount-row");
  const discountEl = document.getElementById("cart-discount");
  const promoLabelEl = document.getElementById("cart-promo-label");
  const totalEl = document.getElementById("cart-total");
  const promoForm = document.getElementById("promo-form") as HTMLFormElement | null;
  const promoInput = document.getElementById("promo-code") as HTMLInputElement | null;
  const promoStatus = document.getElementById("promo-status");
  const promoRemove = document.querySelector<HTMLButtonElement>("[data-promo-remove]");
  const checkoutBtn = document.getElementById("cart-checkout-btn");

  let renderToken = 0;

  function setPromoStatus(message: string, state: "ok" | "error" | "none") {
    if (!promoStatus) return;
    promoStatus.textContent = message;
    promoStatus.classList.toggle("is-ok", state === "ok");
    promoStatus.classList.toggle("is-error", state === "error");
  }

  function renderItems() {
    const items = getCart();
    if (items.length === 0) {
      itemsRoot.hidden = true;
      emptyEl?.removeAttribute("hidden");
      return;
    }
    emptyEl?.setAttribute("hidden", "");
    itemsRoot.hidden = false;
    itemsRoot.innerHTML = items
      .map((line) => {
        const stock = Math.max(1, Number(line.stock) || 1);
        const lineTotal = line.price * line.qty;
        return `
          <article class="cart-item" data-cart-line="${escapeHtml(line.id)}">
            <a class="cart-item__media" href="/product/${escapeHtml(line.slug)}" tabindex="-1" aria-hidden="true">
              <img src="${escapeHtml(assetUrl(line.image))}" alt="" width="800" height="800" loading="lazy" decoding="async" />
            </a>
            <div class="cart-item__info">
              <a class="cart-item__title" href="/product/${escapeHtml(line.slug)}">${escapeHtml(line.name)}</a>
              <span class="cart-item__meta">Артикул: ${escapeHtml(line.sku)} · ${formatUAH(line.price)} / шт.</span>
              <div class="cart-item__controls">
                <div class="qty-stepper" role="group" aria-label="Кількість ${escapeHtml(line.name)}">
                  <button type="button" data-cart-action="dec" data-id="${escapeHtml(line.id)}" aria-label="Зменшити кількість">−</button>
                  <input
                    type="number"
                    inputmode="numeric"
                    min="1"
                    max="${stock}"
                    value="${line.qty}"
                    data-cart-qty
                    data-id="${escapeHtml(line.id)}"
                    aria-label="Кількість ${escapeHtml(line.name)}"
                  />
                  <button type="button" data-cart-action="inc" data-id="${escapeHtml(line.id)}" aria-label="Збільшити кількість">+</button>
                </div>
                <button class="link-btn" type="button" data-cart-action="remove" data-id="${escapeHtml(line.id)}">Видалити</button>
              </div>
            </div>
            <div class="cart-item__price">
              <span class="price">${formatUAH(lineTotal)}</span>
              ${line.qty > 1 ? `<span class="muted" style="font-size:0.78rem">${line.qty} × ${formatUAH(line.price)}</span>` : ""}
            </div>
          </article>
        `;
      })
      .join("");
  }

  async function renderSummary() {
    const token = ++renderToken;
    const items = getCart();
    const subtotal = cartSubtotal();
    if (items.length === 0) {
      summaryEl?.setAttribute("hidden", "");
      if (summaryCountEl) summaryCountEl.textContent = "0";
      if (subtotalEl) subtotalEl.textContent = formatUAH(0);
      if (totalEl) totalEl.textContent = formatUAH(0);
      return;
    }
    summaryEl?.removeAttribute("hidden");
    if (summaryCountEl) summaryCountEl.textContent = String(cartCount());
    if (subtotalEl) subtotalEl.textContent = formatUAH(subtotal);
    if (checkoutBtn) checkoutBtn.setAttribute("href", "/checkout");

    const applied = getAppliedPromoCode();
    if (promoRemove) promoRemove.hidden = !applied;
    if (!applied) {
      discountRow?.setAttribute("hidden", "");
      if (discountEl) discountEl.textContent = formatUAH(0);
      if (totalEl) totalEl.textContent = formatUAH(subtotal);
      setPromoStatus("", "none");
      return;
    }

    if (promoInput && document.activeElement !== promoInput) promoInput.value = applied;
    setPromoStatus("Перевіряємо промокод…", "none");
    const validation = await validatePromoCode(applied, subtotal);
    if (token !== renderToken) return;

    if (validation.ok) {
      discountRow?.removeAttribute("hidden");
      if (discountEl) discountEl.textContent = `−${formatUAH(validation.discount)}`;
      if (promoLabelEl) promoLabelEl.textContent = `(${validation.code})`;
      if (totalEl) totalEl.textContent = formatUAH(subtotal - validation.discount);
      setPromoStatus(validation.message, "ok");
    } else {
      discountRow?.setAttribute("hidden", "");
      if (discountEl) discountEl.textContent = formatUAH(0);
      if (totalEl) totalEl.textContent = formatUAH(subtotal);
      setPromoStatus(validation.message, "error");
    }
  }

  function renderAll() {
    if (loadingEl) loadingEl.hidden = true;
    renderItems();
    void renderSummary();
  }

  itemsEl.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest<HTMLButtonElement>("[data-cart-action]");
    if (!button) return;
    const id = button.dataset.id ?? "";
    const action = button.dataset.cartAction;
    const line = getCart().find((item) => item.id === id);
    if (!line) return;
    if (action === "remove") {
      removeFromCart(id);
      showToast(`${line.name} видалено з кошика`);
    } else if (action === "inc") {
      if (line.qty >= line.stock) {
        showToast(`На складі лише ${line.stock} шт.`, { type: "error" });
        return;
      }
      updateQty(id, line.qty + 1);
    } else if (action === "dec") {
      if (line.qty <= 1) {
        removeFromCart(id);
        showToast(`${line.name} видалено з кошика`);
        return;
      }
      updateQty(id, line.qty - 1);
    }
  });

  itemsEl.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement | null;
    if (!input?.matches("[data-cart-qty]")) return;
    const id = input.dataset.id ?? "";
    const line = getCart().find((item) => item.id === id);
    if (!line) return;
    const next = Math.floor(Number(input.value) || 1);
    if (next > line.stock) {
      showToast(`На складі лише ${line.stock} шт.`, { type: "error" });
    }
    updateQty(id, next);
  });

  promoForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!promoInput) return;
    const code = promoInput.value.trim().toUpperCase();
    promoInput.value = code;
    if (!code) {
      setPromoStatus("Введіть промокод.", "error");
      promoInput.focus();
      return;
    }
    const button = promoForm.querySelector<HTMLButtonElement>("button[type='submit']");
    if (button) button.disabled = true;
    setPromoStatus("Перевіряємо промокод…", "none");
    try {
      const validation = await validatePromoCode(code, cartSubtotal());
      if (validation.ok) {
        setAppliedPromoCode(code);
        showToast(`Промокод ${code} застосовано`);
      } else {
        clearAppliedPromoCode();
      }
      await renderSummary();
      if (!validation.ok) setPromoStatus(validation.message, "error");
    } finally {
      if (button) button.disabled = false;
    }
  });

  promoRemove?.addEventListener("click", () => {
    clearAppliedPromoCode();
    if (promoInput) promoInput.value = "";
    setPromoStatus("Промокод видалено.", "none");
    void renderSummary();
  });

  window.addEventListener("ecoflow:cart", renderAll);
  initCartBadges();
  renderAll();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initCartPage);
  else initCartPage();
}
