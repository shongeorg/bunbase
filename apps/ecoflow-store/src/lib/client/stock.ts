import { openRealtime } from "./bunbase";

interface StockSnapshotValue {
  stock?: number;
  status?: string;
  sku?: string;
}

function stockLabel(stock: number, format: string): string {
  if (format === "short") {
    if (stock <= 0) return "Немає в наявності";
    if (stock <= 5) return `Залишилось ${stock} шт.`;
    return `${stock} шт. в наявності`;
  }
  if (format === "line") {
    if (stock <= 0) return "Немає в наявності";
    if (stock <= 5) return `Залишилось лише ${stock} шт.`;
    return `В наявності: ${stock} шт.`;
  }
  return stock <= 0 ? "Немає" : `${stock} шт.`;
}

function applyStock(productId: string, rawStock: number) {
  const stock = Math.max(0, Math.floor(rawStock));
  document
    .querySelectorAll<HTMLElement>(`[data-live-stock][data-product-id="${CSS.escape(productId)}"]`)
    .forEach((element) => {
      const format = element.dataset.stockFormat ?? "short";
      const textTarget = element.querySelector<HTMLElement>("[data-stock-text]") ?? element;
      textTarget.textContent = stockLabel(stock, format);
      element.classList.toggle("is-low", stock > 0 && stock <= 5);
      element.classList.toggle("is-out", stock <= 0);
    });

  document
    .querySelectorAll<HTMLButtonElement>(
      `[data-add-to-cart][data-product-id="${CSS.escape(productId)}"]`,
    )
    .forEach((button) => {
      button.dataset.stock = String(stock);
      const label = button.querySelector<HTMLElement>("[data-add-label]");
      const defaultLabel = button.dataset.label ?? label?.textContent ?? "В кошик";
      if (stock <= 0) {
        button.disabled = true;
        if (label) label.textContent = "Немає в наявності";
      } else {
        button.disabled = false;
        if (label && button.dataset.stockWasOut === "true") label.textContent = defaultLabel;
        else if (label && label.textContent === "Немає в наявності") label.textContent = defaultLabel;
      }
      button.dataset.stockWasOut = stock <= 0 ? "true" : "false";
    });

  document.querySelectorAll<HTMLButtonElement>("[data-buy-now]").forEach((button) => {
    if (button.dataset.productId === productId) {
      button.dataset.stock = String(stock);
      button.disabled = stock <= 0;
    }
  });

  const qtyInput = document.getElementById("product-qty") as HTMLInputElement | null;
  if (qtyInput) {
    const current = Number(qtyInput.value) || 1;
    qtyInput.max = String(Math.max(1, stock));
    if (stock > 0 && current > stock) qtyInput.value = String(stock);
  }
}

function handleNodeValue(productId: string, value: unknown) {
  if (!value || typeof value !== "object") return;
  const stock = Number((value as StockSnapshotValue).stock);
  if (!Number.isFinite(stock)) return;
  applyStock(productId, stock);
}

export function initLiveStock() {
  const productIds = new Set<string>();
  document.querySelectorAll<HTMLElement>("[data-live-stock][data-product-id]").forEach((el) => {
    if (el.dataset.productId) productIds.add(el.dataset.productId);
  });
  document.querySelectorAll<HTMLElement>("[data-add-to-cart][data-product-id]").forEach((el) => {
    if (el.dataset.productId) productIds.add(el.dataset.productId);
  });
  if (productIds.size === 0) return;

  // Normalize initial add-to-cart labels so live updates can restore them.
  document.querySelectorAll<HTMLButtonElement>("[data-add-to-cart]").forEach((button) => {
    const label = button.querySelector<HTMLElement>("[data-add-label]");
    if (label && !button.dataset.label) button.dataset.label = label.textContent?.trim() ?? "В кошик";
  });

  let ws;
  try {
    ws = openRealtime({ reconnect: true });
  } catch {
    return;
  }

  void ws
    .connect()
    .then(async () => {
      for (const productId of productIds) {
        if (!ws) return;
        try {
          await ws.subscribePath(`/stock/${productId}`, {
            onSnapshot(snapshot) {
              if (snapshot.exists) handleNodeValue(productId, snapshot.value);
            },
            onEvent(event) {
              if (event.eventType === "realtime.deleted") return;
              const value = event.data?.value ?? event.data;
              handleNodeValue(productId, value);
            },
          });
        } catch {
          // Missing stock node or rule denial should never break the storefront.
        }
      }
    })
    .catch(() => {
      // Realtime is an enhancement: SSR stock remains visible if the socket is down.
    });
}
