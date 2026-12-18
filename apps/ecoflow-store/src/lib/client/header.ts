import { assetUrl } from "../config";
import { addToCart, initCartBadges } from "./cart";
import { initAuthUi } from "./auth-dialog";
import { initLiveStock } from "./stock";
import { showToast } from "./toast";

let cartActionsInitialized = false;

function addProductFromDataset(
  data: DOMStringMap,
  qty: number,
): boolean {
  const id = data.productId ?? "";
  if (!id) return false;
  const stock = Number(data.stock) || 0;
  const added = addToCart(
    {
      id,
      slug: data.slug ?? "",
      sku: data.sku ?? "",
      name: data.name ?? "Товар",
      price: Number(data.price) || 0,
      image: assetUrl(data.image),
      stock,
    },
    qty,
  );
  if (added === 0) {
    showToast("Товар закінчився на складі", { type: "error" });
    return false;
  }
  return true;
}

function initCartActions() {
  if (cartActionsInitialized) return;
  cartActionsInitialized = true;

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const buyNow = target.closest<HTMLButtonElement>("[data-buy-now]");
    if (buyNow) {
      event.preventDefault();
      const qtyInput = document.getElementById("product-qty") as HTMLInputElement | null;
      const qty = Math.max(1, Math.floor(Number(qtyInput?.value) || 1));
      if (addProductFromDataset(buyNow.dataset, qty)) {
        window.location.href = "/cart";
      }
      return;
    }

    const button = target.closest<HTMLButtonElement>("[data-add-to-cart]");
    if (!button) return;
    event.preventDefault();
    let qty = 1;
    if (button.dataset.useQty !== undefined) {
      const qtyInput = document.getElementById("product-qty") as HTMLInputElement | null;
      qty = Math.max(1, Math.floor(Number(qtyInput?.value) || 1));
    }
    if (addProductFromDataset(button.dataset, qty)) {
      showToast(`${button.dataset.name ?? "Товар"} — у кошику`, {
        linkHref: "/cart",
        linkText: "Кошик",
      });
    }
  });
}

export function initSiteChrome() {
  initAuthUi();
  initCartBadges();
  initCartActions();
  initLiveStock();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSiteChrome);
  } else {
    initSiteChrome();
  }
}
