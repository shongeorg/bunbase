import { assetUrl } from "../config";
import {
  DELIVERY_LABELS,
  errorMessage,
  escapeHtml,
  formatDate,
  formatUAH,
  ORDER_FLOW,
  ORDER_STATUS_LABELS,
  orderNumberFromId,
  PAYMENT_LABELS,
} from "../format";
import type { Doc, Order } from "../types";
import { openRealtime } from "./bunbase";
import { ensureCustomerProfile, type SessionUserLike } from "./customer";
import { project } from "./bunbase";
import { getSession, isManager, sessionDisplayName } from "./session";
import { showToast } from "./toast";

function setHidden(el: Element | null, hidden: boolean) {
  if (!el) return;
  if (hidden) el.setAttribute("hidden", "");
  else el.removeAttribute("hidden");
}

function statusTrackHtml(status: string): string {
  if (status === "cancelled") {
    return `<ol class="status-track" aria-label="Статус замовлення"><li class="is-cancelled">${escapeHtml(ORDER_STATUS_LABELS.cancelled ?? "Скасовано")}</li></ol>`;
  }
  const currentIndex = ORDER_FLOW.indexOf(status as (typeof ORDER_FLOW)[number]);
  return `<ol class="status-track" aria-label="Статус замовлення">${ORDER_FLOW.map((step, index) => {
    const cls =
      currentIndex >= 0 && index === currentIndex
        ? "is-current"
        : currentIndex >= 0 && index < currentIndex
          ? "is-done"
          : "";
    return `<li class="${cls}">${escapeHtml(ORDER_STATUS_LABELS[step] ?? step)}</li>`;
  }).join("")}</ol>`;
}

function orderCardHtml(order: Order): string {
  const number = order.orderNumber || orderNumberFromId(order.id);
  const items = order.items ?? [];
  const discount = Number(order.discount) || 0;
  return `
    <article class="order-card" data-order-id="${escapeHtml(order.id)}">
      <div class="order-card__head">
        <div>
          <div class="order-number">${escapeHtml(number)}</div>
          <div class="muted" style="font-size:0.82rem">від ${escapeHtml(formatDate(order.createdAt))}</div>
        </div>
        <span class="status-pill status-${escapeHtml(order.status)}">${escapeHtml(ORDER_STATUS_LABELS[order.status] ?? order.status)}</span>
      </div>
      ${statusTrackHtml(order.status)}
      <ul class="order-card__items" role="list">
        ${items
          .map(
            (item) => `
              <li class="order-item-row">
                <img src="${escapeHtml(assetUrl(item.image))}" alt="" width="800" height="800" loading="lazy" decoding="async" />
                <div>
                  <div class="order-item-row__name">${escapeHtml(item.name)}</div>
                  <div class="order-item-row__meta">${item.qty} × ${formatUAH(item.price)}</div>
                </div>
                <span class="order-item-row__price">${formatUAH(item.price * item.qty)}</span>
              </li>
            `,
          )
          .join("")}
      </ul>
      <div class="order-card__foot">
        <div class="muted" style="font-size:0.84rem; line-height:1.5">
          <div>${escapeHtml(DELIVERY_LABELS[order.deliveryMethod] ?? order.deliveryMethod)}</div>
          <div>${escapeHtml(order.city || "")}${order.address ? `, ${escapeHtml(order.address)}` : ""}</div>
          <div>${escapeHtml(PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod)}</div>
        </div>
        <div style="text-align:end">
          ${discount > 0 ? `<div class="muted" style="font-size:0.8rem">Знижка −${formatUAH(discount)}${order.promoCode ? ` (${escapeHtml(order.promoCode)})` : ""}</div>` : ""}
          <div class="price" style="font-size:1.2rem">${formatUAH(order.total)}</div>
        </div>
      </div>
      <div class="cluster">
        <a class="btn btn--outline btn--sm" href="/chat">
          Обговорити замовлення в чаті
        </a>
      </div>
    </article>
  `;
}

function initAccountPage() {
  const gate = document.getElementById("account-gate");
  const managerNote = document.getElementById("account-manager");
  const loading = document.getElementById("account-loading");
  const content = document.getElementById("account-content");
  const ordersEl = document.getElementById("account-orders");
  const ordersEmpty = document.getElementById("account-orders-empty");
  const liveStatus = document.getElementById("orders-live-status");
  const profileEl = document.getElementById("account-profile");
  const successEl = document.getElementById("account-success");
  const errorEl = document.getElementById("account-error");
  if (!ordersEl || !profileEl) return;

  let viewToken = 0;
  let orders: Order[] = [];
  let activeUserId = "";
  let ws: ReturnType<typeof openRealtime> | null = null;
  let wsToken = 0;

  function showOnly(section: Element | null) {
    for (const el of [gate, managerNote, loading, content]) setHidden(el, el !== section);
  }

  function setError(message: string) {
    if (!errorEl) return;
    if (!message) {
      errorEl.hidden = true;
      errorEl.textContent = "";
      return;
    }
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function closeRealtime() {
    wsToken++;
    if (ws) {
      try {
        ws.disconnect();
      } catch {
        // ignore
      }
      ws = null;
    }
  }

  function updateLiveStatus(status: string) {
    if (!liveStatus) return;
    const map: Record<string, string> = {
      connected: "Оновлення статусів у реальному часі",
      connecting: "Підключення до realtime…",
      reconnecting: "Перепідключення до realtime…",
      error: "Realtime тимчасово недоступний",
      disconnected: "Realtime відключено",
      idle: "Realtime очікує",
    };
    liveStatus.textContent = map[status] ?? status;
  }

  function renderOrders() {
    if (orders.length === 0) {
      ordersEl!.innerHTML = "";
      setHidden(ordersEmpty, false);
      updateLiveStatus("idle");
      return;
    }
    setHidden(ordersEmpty, true);
    ordersEl!.innerHTML = orders.map(orderCardHtml).join("");
  }

  function renderProfile(user: SessionUserLike, profile: Awaited<ReturnType<typeof ensureCustomerProfile>> | null) {
    const name = profile?.name || sessionDisplayName(getSession());
    const phone = profile?.phone || String(user.data?.phone ?? "") || "Не вказано";
    const city = profile?.city || "Не вказано";
    const ordersCount = profile?.ordersCount ?? orders.length;
    const totalSpent = profile?.totalSpent ?? orders.reduce((sum, order) => sum + (Number(order.total) || 0), 0);
    profileEl!.innerHTML = `
      <div class="cluster" style="margin-block-end:1rem">
        <span class="avatar avatar--dark" aria-hidden="true">${escapeHtml(
          name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() ?? "")
            .join("") || "EF",
        )}</span>
        <div>
          <strong style="display:block;font-size:1.05rem">${escapeHtml(name)}</strong>
          <span class="muted" style="font-size:0.82rem">${escapeHtml(profile?.tier ?? "Клієнт")} · EcoFlow Store</span>
        </div>
      </div>
      <dl class="profile-list">
        <div><dt>Email</dt><dd>${escapeHtml(user.email)}</dd></div>
        <div><dt>Телефон</dt><dd>${escapeHtml(phone)}</dd></div>
        <div><dt>Місто</dt><dd>${escapeHtml(city)}</dd></div>
        <div><dt>Замовлень</dt><dd>${escapeHtml(ordersCount)}</dd></div>
        <div><dt>Сума покупок</dt><dd>${formatUAH(totalSpent)}</dd></div>
      </dl>
    `;
  }

  function applyStatusUpdate(orderId: string, value: unknown) {
    if (!value || typeof value !== "object") return;
    const update = value as { status?: string; updatedAt?: string };
    if (!update.status) return;
    const order = orders.find((item) => item.id === orderId);
    if (!order || order.status === update.status) return;
    order.status = update.status;
    order.updatedAt = update.updatedAt ?? new Date().toISOString();
    renderOrders();
    const number = order.orderNumber || orderNumberFromId(order.id);
    showToast(
      `Замовлення ${number}: ${ORDER_STATUS_LABELS[update.status] ?? update.status}`,
      { linkHref: "/account", linkText: "Кабінет" },
    );
  }

  async function subscribeOrderStatuses(userId: string) {
    closeRealtime();
    if (orders.length === 0) {
      updateLiveStatus("idle");
      return;
    }
    const token = wsToken;
    let client;
    try {
      client = openRealtime({ reconnect: true });
    } catch {
      updateLiveStatus("error");
      return;
    }
    ws = client;
    client.onStatus((status) => {
      if (token === wsToken) updateLiveStatus(status);
    });
    try {
      await client.connect();
      if (token !== wsToken || activeUserId !== userId) {
        client.disconnect();
        return;
      }
      for (const order of orders) {
        if (token !== wsToken || activeUserId !== userId) return;
        try {
          await client.subscribePath(`/order-status/${order.id}`, {
            onSnapshot(snapshot) {
              if (token === wsToken && snapshot.exists) applyStatusUpdate(order.id, snapshot.value);
            },
            onEvent(event) {
              if (token !== wsToken) return;
              applyStatusUpdate(order.id, event.data?.value ?? event.data);
            },
          });
        } catch (error) {
          console.warn("[ecoflow] order status subscribe failed", order.id, error);
        }
      }
    } catch (error) {
      console.warn("[ecoflow] realtime connect failed", error);
      if (token === wsToken) updateLiveStatus("error");
    }
  }

  async function prepare() {
    const token = ++viewToken;
    closeRealtime();
    activeUserId = "";
    setError("");
    if (successEl) successEl.hidden = true;

    const session = getSession();
    if (!session) {
      showOnly(gate);
      return;
    }
    if (isManager()) {
      showOnly(managerNote);
      return;
    }

    activeUserId = session.user.id;
    showOnly(loading);
    const user: SessionUserLike = {
      id: session.user.id,
      email: session.user.email,
      data: session.user.data,
    };

    let profile = null;
    try {
      profile = await ensureCustomerProfile(user);
    } catch (error) {
      console.warn("[ecoflow] failed to load customer profile", error);
    }

    try {
      const result = await project.documents("orders").list({ limit: 100 });
      if (token !== viewToken) return;
      const docs = result.documents as unknown as Doc<Order>[];
      orders = docs
        .map((doc) => ({ ...doc.data, id: doc.data.id || doc.id }))
        .filter((order) => order.userId === user.id || order.customerId === user.id)
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      orders = orders.map((order) => ({ ...order, orderNumber: order.orderNumber || orderNumberFromId(order.id) }));
    } catch (error) {
      if (token !== viewToken) return;
      orders = [];
      setError(errorMessage(error));
    }

    renderProfile(user, profile);
    renderOrders();

    const orderedId = new URLSearchParams(window.location.search).get("order");
    if (orderedId && successEl) {
      const found = orders.find((order) => order.id === orderedId);
      const number = found ? found.orderNumber || orderNumberFromId(found.id) : orderedId;
      successEl.innerHTML = `<span><strong>Замовлення ${escapeHtml(number)} оформлено!</strong> Менеджер уже бачить його в панелі. Статус оновлюватиметься тут автоматично.</span>`;
      successEl.hidden = false;
    }

    showOnly(content);
    void subscribeOrderStatuses(user.id);
  }

  window.addEventListener("ecoflow:auth", () => {
    void prepare();
  });

  void prepare();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAccountPage);
  else initAccountPage();
}
