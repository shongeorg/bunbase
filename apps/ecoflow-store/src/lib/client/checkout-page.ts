import { assetUrl } from "../config";
import { errorMessage, escapeHtml, formatUAH } from "../format";
import { clearCart, getCart, cartSubtotal, initCartBadges } from "./cart";
import {
  ensureCustomerProfile,
  recordOrderInProfile,
  type SessionUserLike,
} from "./customer";
import { project } from "./bunbase";
import { clearAppliedPromoCode, getAppliedPromoCode, validatePromoCode } from "./promo";
import { getSession, isManager } from "./session";
import { showToast } from "./toast";
import type { CustomerProfile, Order, OrderItem } from "../types";

function setHidden(el: Element | null, hidden: boolean) {
  if (!el) return;
  if (hidden) el.setAttribute("hidden", "");
  else el.removeAttribute("hidden");
}

function initCheckoutPage() {
  const gate = document.getElementById("checkout-gate");
  const managerGate = document.getElementById("checkout-manager");
  const loading = document.getElementById("checkout-loading");
  const empty = document.getElementById("checkout-empty");
  const content = document.getElementById("checkout-content");
  const form = document.getElementById("checkout-form") as HTMLFormElement | null;
  const summaryItems = document.getElementById("checkout-summary-items");
  const summaryCount = document.getElementById("checkout-summary-count");
  const summarySubtotal = document.getElementById("checkout-summary-subtotal");
  const summaryDiscountRow = document.getElementById("checkout-summary-discount-row");
  const summaryDiscount = document.getElementById("checkout-summary-discount");
  const summaryPromo = document.getElementById("checkout-promo-note");
  const summaryTotal = document.getElementById("checkout-summary-total");
  const errorBox = document.getElementById("checkout-error");
  const submitButton = document.getElementById("checkout-submit") as HTMLButtonElement | null;

  if (!form) return;
  const formRoot = form;

  let viewToken = 0;
  let profile: CustomerProfile | null = null;
  let currentUser: SessionUserLike | null = null;
  let submitting = false;
  let discount = 0;

  function showOnly(section: Element | null) {
    for (const el of [gate, managerGate, empty, content, loading]) {
      setHidden(el, el !== section);
    }
  }

  function fillForm(user: SessionUserLike, customer: CustomerProfile) {
    const setValue = (name: string, value: string) => {
      const field = formRoot.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
      if (field) field.value = value;
    };
    setValue("customerName", customer.name || String(user.data?.displayName ?? "") || user.email.split("@")[0]!);
    setValue("customerPhone", customer.phone || String(user.data?.phone ?? ""));
    setValue("city", customer.city || "Київ");
    setValue("address", customer.address || "");
    const email = formRoot.elements.namedItem("customerEmail") as HTMLInputElement | null;
    if (email) email.value = user.email;
  }

  async function renderSummary(token: number) {
    const items = getCart();
    const subtotal = cartSubtotal();
    if (summaryItems) {
      summaryItems.innerHTML = items
        .map(
          (line) => `
            <div class="order-item-row">
              <img src="${escapeHtml(assetUrl(line.image))}" alt="" width="800" height="800" loading="lazy" decoding="async" />
              <div>
                <div class="order-item-row__name">${escapeHtml(line.name)}</div>
                <div class="order-item-row__meta">${line.qty} × ${formatUAH(line.price)}</div>
              </div>
              <span class="order-item-row__price">${formatUAH(line.price * line.qty)}</span>
            </div>
          `,
        )
        .join("");
    }
    if (summaryCount) summaryCount.textContent = String(items.reduce((sum, line) => sum + line.qty, 0));
    if (summarySubtotal) summarySubtotal.textContent = formatUAH(subtotal);

    const applied = getAppliedPromoCode();
    discount = 0;
    if (applied) {
      const validation = await validatePromoCode(applied, subtotal);
      if (token !== viewToken) return;
      if (validation.ok) {
        discount = validation.discount;
      }
      if (summaryPromo) {
        summaryPromo.hidden = false;
        summaryPromo.className = `promo-status ${validation.ok ? "is-ok" : "is-error"}`;
        summaryPromo.textContent = validation.ok
          ? `Промокод ${validation.code}: ${validation.message}`
          : `Промокод ${applied}: ${validation.message}`;
      }
    } else if (summaryPromo) {
      summaryPromo.hidden = true;
      summaryPromo.textContent = "";
    }

    if (summaryDiscountRow) setHidden(summaryDiscountRow, discount <= 0);
    if (summaryDiscount) summaryDiscount.textContent = `−${formatUAH(discount)}`;
    if (summaryTotal) summaryTotal.textContent = formatUAH(Math.max(0, subtotal - discount));
  }

  async function prepare() {
    const token = ++viewToken;
    hideError();
    const session = getSession();
    if (!session) {
      currentUser = null;
      showOnly(gate);
      return;
    }
    if (isManager()) {
      currentUser = null;
      showOnly(managerGate);
      return;
    }
    if (getCart().length === 0) {
      currentUser = null;
      showOnly(empty);
      return;
    }
    showOnly(loading);
    currentUser = {
      id: session.user.id,
      email: session.user.email,
      data: session.user.data,
    };
    try {
      profile = await ensureCustomerProfile(currentUser);
    } catch (error) {
      console.warn("[ecoflow] profile unavailable during checkout", error);
      profile = {
        id: currentUser.id,
        userId: currentUser.id,
        name: String(currentUser.data?.displayName ?? currentUser.email.split("@")[0] ?? "Клієнт"),
        email: currentUser.email,
        phone: String(currentUser.data?.phone ?? ""),
        city: "Київ",
        address: "",
        tier: "Клієнт",
      };
    }
    if (token !== viewToken) return;
    fillForm(currentUser, profile);
    await renderSummary(token);
    if (token !== viewToken) return;
    showOnly(content);
  }

  function hideError() {
    if (errorBox) {
      errorBox.hidden = true;
      errorBox.textContent = "";
    }
  }

  function showError(message: string) {
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }
    showToast(message, { type: "error" });
  }

  function setSubmitting(value: boolean) {
    submitting = value;
    if (!submitButton) return;
    submitButton.disabled = value;
    theLabel(value);
  }

  function theLabel(busy: boolean) {
    if (!submitButton) return;
    const label = submitButton.querySelector<HTMLElement>("[data-submit-label]");
    if (!label) return;
    if (!submitButton.dataset.idleLabel) submitButton.dataset.idleLabel = label.textContent ?? "Підтвердити замовлення";
    label.textContent = busy ? "Оформлюємо замовлення…" : submitButton.dataset.idleLabel;
  }

  function makeOrderId(): { orderId: string; orderNumber: string } {
    const year = new Date().getFullYear();
    const stamp = Date.now().toString(36).toUpperCase();
    const random = Math.floor(1000 + Math.random() * 9000);
    return {
      orderId: `ORD-${year}-${stamp}`,
      orderNumber: `EF-${year}-${random}`,
    };
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting || !currentUser) return;
    hideError();
    if (!form.reportValidity()) return;

    const items = getCart();
    if (items.length === 0) {
      showOnly(empty);
      return;
    }

    setSubmitting(true);
    try {
      const user = currentUser;
      const subtotal = cartSubtotal();
      const applied = getAppliedPromoCode();
      let finalDiscount = 0;
      let finalPromo: string | null = null;
      if (applied) {
        const validation = await validatePromoCode(applied, subtotal);
        if (validation.ok) {
          finalDiscount = validation.discount;
          finalPromo = validation.code;
        }
      }
      const total = Math.max(0, subtotal - finalDiscount);
      const data = new FormData(form);
      const str = (name: string) => String(data.get(name) ?? "").trim();
      const now = new Date().toISOString();
      const { orderId, orderNumber } = makeOrderId();
      const orderItems: OrderItem[] = items.map((line) => ({
        productId: line.id,
        sku: line.sku,
        name: line.name,
        price: line.price,
        qty: line.qty,
        image: assetUrl(line.image),
      }));
      const order: Order = {
        id: orderId,
        orderNumber,
        userId: user.id,
        customerId: user.id,
        customerName: str("customerName"),
        customerEmail: user.email,
        customerPhone: str("customerPhone"),
        city: str("city"),
        address: str("address"),
        deliveryMethod: str("deliveryMethod") || "nova-poshta",
        paymentMethod: str("paymentMethod") || "card",
        comment: str("comment"),
        items: orderItems,
        subtotal,
        discount: finalDiscount,
        promoCode: finalPromo,
        total,
        status: "new",
        createdAt: now,
        updatedAt: now,
        history: [{ status: "new", at: now, by: "customer" }],
      };

      await project.documents("orders").create({ id: orderId, data: { ...order } });

      try {
        await project.realtime.set(`/order-status/${orderId}`, {
          orderId,
          customerId: user.id,
          status: "new",
          updatedAt: now,
        });
      } catch (error) {
        console.warn("[ecoflow] initial order status node failed", error);
      }

      if (profile) {
        try {
          await recordOrderInProfile(profile, total);
        } catch (error) {
          console.warn("[ecoflow] profile totals update failed", error);
        }
      }

      clearCart();
      clearAppliedPromoCode();
      showToast("Замовлення оформлено! Статус оновлюватиметься наживо.");
      window.location.href = `/account?order=${encodeURIComponent(orderId)}`;
    } catch (error) {
      showError(errorMessage(error));
      setSubmitting(false);
    }
  });

  window.addEventListener("ecoflow:auth", () => {
    void prepare();
  });

  window.addEventListener("ecoflow:cart", () => {
    if (!currentUser) {
      void prepare();
      return;
    }
    if (getCart().length === 0) {
      showOnly(empty);
      return;
    }
    void renderSummary(viewToken);
  });

  initCartBadges();
  void prepare();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initCheckoutPage);
  else initCheckoutPage();
}
