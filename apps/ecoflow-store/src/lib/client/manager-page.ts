import { assetUrl } from "../config";
import {
  DELIVERY_LABELS,
  errorMessage,
  escapeHtml,
  formatDate,
  formatDateOnly,
  formatTime,
  formatUAH,
  nextOrderStatus,
  orderNumberFromId,
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  PAYMENT_LABELS,
} from "../format";
import type {
  Category,
  ChatMessage,
  Conversation,
  Doc,
  Order,
  OrderItem,
  Product,
} from "../types";
import { openRealtime, project } from "./bunbase";
import { getSession, isManager, sessionDisplayName } from "./session";
import { showToast } from "./toast";

type ManagerTab = "orders" | "chats" | "products" | "nodes" | "analytics";
type ProductSubmitMode = "new" | "edit";

const PRODUCT_IMAGE_FALLBACK = [
  "/assets/products/delta-pro-3.svg",
  "/assets/products/delta-2-max.svg",
  "/assets/products/delta-2.svg",
  "/assets/products/river-2-pro.svg",
  "/assets/products/river-2.svg",
  "/assets/products/solar-220w.svg",
  "/assets/products/solar-400w.svg",
  "/assets/products/delta-2-battery.svg",
  "/assets/products/delta-pro-battery.svg",
  "/assets/products/smart-home-panel-2.svg",
  "/assets/products/alternator-charger.svg",
  "/assets/products/bag-delta-2.svg",
];

interface CachedNode {
  exists: boolean;
  value: unknown;
  version?: number;
}

function setHidden(el: Element | null, hidden: boolean) {
  if (!el) return;
  if (hidden) el.setAttribute("hidden", "");
  else el.removeAttribute("hidden");
}

function mapDocs<T>(docs: unknown): T[] {
  return (docs as Doc<Record<string, unknown>>[]).map((doc) => ({
    ...doc.data,
    id: (doc.data?.id as string | undefined) || doc.id,
  })) as unknown as T[];
}

function makeMessageId(): string {
  try {
    return `msg_${crypto.randomUUID()}`;
  } catch {
    return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function shortStamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatTime(iso);
  return formatDateOnly(iso);
}

function stockStatusOf(stock: number): "in_stock" | "low_stock" | "out_of_stock" {
  if (stock <= 0) return "out_of_stock";
  return stock <= 5 ? "low_stock" : "in_stock";
}

function stockStatusLabel(stock: number): string {
  const status = stockStatusOf(stock);
  if (status === "out_of_stock") return "Немає в наявності";
  if (status === "low_stock") return "Мало на складі";
  return "В наявності";
}

function stockStatusBadge(stock: number): string {
  const status = stockStatusOf(stock);
  const cls =
    status === "out_of_stock"
      ? "badge--red"
      : status === "low_stock"
        ? "badge--amber"
        : "badge--lime";
  return `<span class="badge ${cls}">${stockStatusLabel(stock)}</span>`;
}

function orderStatusOptions(current: string): string {
  return ORDER_STATUSES.map(
    (status) =>
      `<option value="${status}"${status === current ? " selected" : ""}>${escapeHtml(
        ORDER_STATUS_LABELS[status] ?? status,
      )}</option>`,
  ).join("");
}

function normalizeNodePath(raw: string): string {
  let path = raw.trim();
  if (!path) return "";
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/+/g, "/");
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path;
}

function orderCardHtml(order: Order): string {
  const number = order.orderNumber || orderNumberFromId(order.id);
  const items = Array.isArray(order.items) ? order.items : [];
  const next = nextOrderStatus(order.status);
  const discount = Number(order.discount) || 0;
  const history = Array.isArray(order.history) ? order.history : [];
  const addressParts = [order.city, order.address].filter(Boolean).join(", ");

  return `
    <article class="manager-order" data-order-id="${escapeHtml(order.id)}">
      <div class="manager-order__row">
        <div class="manager-order__main">
          <div class="manager-order__title">
            <strong class="order-number">${escapeHtml(number)}</strong>
            <span class="status-pill status-${escapeHtml(order.status)}">${escapeHtml(
              ORDER_STATUS_LABELS[order.status] ?? order.status,
            )}</span>
            ${order.promoCode ? `<span class="badge badge--neutral">${escapeHtml(order.promoCode)}</span>` : ""}
          </div>
          <div class="manager-order__meta">
            <span>${escapeHtml(order.customerName || "Клієнт")}</span>
            ${order.customerPhone ? `<span>${escapeHtml(order.customerPhone)}</span>` : ""}
            <span>${escapeHtml(formatDate(order.createdAt))}</span>
            <span>${items.length} поз.</span>
            <strong>${escapeHtml(formatUAH(order.total))}</strong>
          </div>
        </div>
        <div class="manager-order__actions">
          ${
            next
              ? `<button class="btn btn--primary btn--sm" type="button" data-order-next="${escapeHtml(
                  order.id,
                )}" data-next-status="${next}">Далі: ${escapeHtml(
                  ORDER_STATUS_LABELS[next] ?? next,
                )}</button>`
              : ""
          }
          <label class="visually-hidden" for="order-status-${escapeHtml(order.id)}">Статус замовлення ${escapeHtml(number)}</label>
          <select id="order-status-${escapeHtml(order.id)}" data-order-status="${escapeHtml(order.id)}" aria-label="Статус замовлення ${escapeHtml(number)}">
            ${orderStatusOptions(order.status)}
          </select>
        </div>
      </div>
      <details>
        <summary>Деталі замовлення, товари та доставка</summary>
        <div class="manager-order__details">
          <dl>
            <div>
              <dt>Отримувач</dt>
              <dd>${escapeHtml(order.customerName || "—")}</dd>
            </div>
            <div>
              <dt>Телефон</dt>
              <dd>${escapeHtml(order.customerPhone || "—")}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>${escapeHtml(order.customerEmail || "—")}</dd>
            </div>
            <div>
              <dt>Доставка</dt>
              <dd>${escapeHtml(DELIVERY_LABELS[order.deliveryMethod] ?? order.deliveryMethod ?? "—")}</dd>
            </div>
            <div>
              <dt>Адреса</dt>
              <dd>${escapeHtml(addressParts || "—")}</dd>
            </div>
            <div>
              <dt>Оплата</dt>
              <dd>${escapeHtml(PAYMENT_LABELS[order.paymentMethod] ?? order.paymentMethod ?? "—")}</dd>
            </div>
            <div>
              <dt>Промокод / знижка</dt>
              <dd>${
                discount > 0
                  ? `${escapeHtml(order.promoCode || "—")} · −${escapeHtml(formatUAH(discount))}`
                  : "—"
              }</dd>
            </div>
            <div>
              <dt>Коментар</dt>
              <dd>${escapeHtml(order.comment || "—")}</dd>
            </div>
          </dl>
          <ul class="order-card__items" role="list">
            ${items
              .map(
                (item) => `
                  <li class="order-item-row">
                    <img src="${escapeHtml(assetUrl(item.image))}" alt="" width="800" height="800" loading="lazy" decoding="async" />
                    <div>
                      <div class="order-item-row__name">${escapeHtml(item.name)}</div>
                      <div class="order-item-row__meta">${item.qty} × ${escapeHtml(formatUAH(item.price))} · ${escapeHtml(item.sku)}</div>
                    </div>
                    <span class="order-item-row__price">${escapeHtml(formatUAH(item.price * item.qty))}</span>
                  </li>
                `,
              )
              .join("")}
          </ul>
          ${
            history.length > 0
              ? `<div class="muted" style="font-size:0.8rem">Історія статусів: ${history
                  .map(
                    (entry) =>
                      `${escapeHtml(ORDER_STATUS_LABELS[entry.status] ?? entry.status)} (${escapeHtml(
                        formatDate(entry.at),
                      )}${entry.by ? `, ${escapeHtml(entry.by)}` : ""})`,
                  )
                  .join(" → ")}</div>`
              : ""
          }
          <div class="cluster">
            <a class="btn btn--outline btn--sm" href="/manager#chats" data-open-chat="${escapeHtml(
              order.customerId || order.userId || "",
            )}">Написати клієнту в чат</a>
          </div>
        </div>
      </details>
    </article>
  `;
}

function initManagerPage() {
  const gate = document.getElementById("manager-gate");
  const denied = document.getElementById("manager-denied");
  const loading = document.getElementById("manager-loading");
  const app = document.getElementById("manager-app");
  const errorBox = document.getElementById("manager-error");
  const liveStatus = document.getElementById("manager-live-status");

  const ordersEl = document.getElementById("manager-orders");
  const ordersEmpty = document.getElementById("manager-orders-empty");
  const orderFilter = document.getElementById("manager-order-filter") as HTMLSelectElement | null;

  const conversationList = document.getElementById("conversation-list");
  const conversationsEmpty = document.getElementById("conversations-empty");
  const chatCard = document.getElementById("manager-chat-card");
  const chatEmpty = document.getElementById("manager-chat-empty");
  const chatTitle = document.getElementById("manager-chat-title");
  const chatEmail = document.getElementById("manager-chat-email");
  const chatMessages = document.getElementById("manager-chat-messages");
  const chatForm = document.getElementById("manager-chat-form") as HTMLFormElement | null;
  const chatInput = document.getElementById("manager-chat-input") as HTMLTextAreaElement | null;
  const chatSend = document.getElementById("manager-chat-send") as HTMLButtonElement | null;

  const productsBody = document.getElementById("products-table-body");
  const productsEmpty = document.getElementById("products-empty");

  const productDialog = document.getElementById("product-dialog") as HTMLDialogElement | null;
  const productForm = document.getElementById("product-form") as HTMLFormElement | null;
  const productDialogTitle = document.getElementById("product-dialog-title");
  const productAlert = document.getElementById("product-alert");
  const productIdInput = document.getElementById("product-id") as HTMLInputElement | null;
  const productCategorySelect = document.getElementById("product-category") as HTMLSelectElement | null;
  const imageOptions = document.getElementById("product-image-options");
  const productSubmit = document.getElementById("product-submit") as HTMLButtonElement | null;
  const productSubmitLabel = document.querySelector<HTMLElement>("[data-product-submit-label]");

  const confirmDialog = document.getElementById("confirm-dialog") as HTMLDialogElement | null;
  const confirmTitle = document.getElementById("confirm-title");
  const confirmText = document.getElementById("confirm-text");
  const confirmAccept = document.getElementById("confirm-accept") as HTMLButtonElement | null;

  const nodeList = document.getElementById("node-list");
  const nodeListEmpty = document.getElementById("node-list-empty");
  const nodePathInput = document.getElementById("node-path") as HTMLInputElement | null;
  const nodeValueInput = document.getElementById("node-value") as HTMLTextAreaElement | null;
  const nodeStatus = document.getElementById("node-status");
  const nodeLoadBtn = document.getElementById("node-load-btn") as HTMLButtonElement | null;
  const nodeSaveBtn = document.getElementById("node-save-btn") as HTMLButtonElement | null;
  const nodeDeleteBtn = document.getElementById("node-delete-btn") as HTMLButtonElement | null;
  const nodeRefreshBtn = document.getElementById("node-refresh") as HTMLButtonElement | null;

  const analyticsContent = document.getElementById("analytics-content");

  const stats = {
    orders: document.getElementById("stat-orders"),
    newOrders: document.getElementById("stat-new-orders"),
    chats: document.getElementById("stat-chats"),
    lowStock: document.getElementById("stat-low-stock"),
  };
  const tabCounts = {
    orders: document.getElementById("tab-count-orders"),
    chats: document.getElementById("tab-count-chats"),
    products: document.getElementById("tab-count-products"),
  };

  if (
    !ordersEl ||
    !conversationList ||
    !productsBody ||
    !chatForm ||
    !chatInput ||
    !productForm ||
    !productDialog ||
    !productIdInput ||
    !productCategorySelect ||
    !confirmDialog ||
    !confirmTitle ||
    !confirmText ||
    !confirmAccept ||
    !nodeList ||
    !nodePathInput ||
    !nodeValueInput ||
    !nodeStatus ||
    !analyticsContent
  ) {
    return;
  }

  const ordersRoot = ordersEl;
  const conversationRoot = conversationList;
  const productsRoot = productsBody;
  const chatFormRoot = chatForm;
  const chatInputRoot = chatInput;
  const productFormRoot = productForm;
  const productDialogRoot = productDialog;
  const productCategoryRoot = productCategorySelect;
  const confirmDialogRoot = confirmDialog;
  const confirmTitleRoot = confirmTitle;
  const confirmTextRoot = confirmText;
  const confirmAcceptRoot = confirmAccept;
  const nodeListRoot = nodeList;
  const nodePathRoot = nodePathInput;
  const nodeValueRoot = nodeValueInput;
  const nodeStatusRoot = nodeStatus;
  const analyticsRoot = analyticsContent;

  let viewToken = 0;
  let wsToken = 0;
  let nodeFetchToken = 0;
  let ws: ReturnType<typeof openRealtime> | null = null;
  let managerId = "";
  let managerName = "Менеджер EcoFlow";
  let orders: Order[] = [];
  let products: Product[] = [];
  let categories: Category[] = [];
  let conversations: Conversation[] = [];
  let messages: ChatMessage[] = [];
  let activeTab: ManagerTab = "orders";
  let activeConversationId: string | null = null;
  let orderFilterValue = "all";
  let sending = false;
  let pendingProductRender = false;
  let listenersBound = false;
  let editingProductId: string | null = null;
  let slugTouched = false;
  let productSaving = false;
  let nodeBusy = false;
  let nodeRefreshTimer: number | null = null;
  let pendingConfirmAction: (() => void | Promise<void>) | null = null;
  const busyOrders = new Set<string>();
  const busyStock = new Set<string>();
  const markingRead = new Set<string>();
  const seenStreamIds = new Set<string>();
  const nodeCache = new Map<string, CachedNode>();

  function showOnly(section: Element | null) {
    for (const el of [gate, denied, loading, app]) setHidden(el, el !== section);
  }

  function setError(message: string) {
    if (!errorBox) return;
    if (!message) {
      errorBox.hidden = true;
      errorBox.textContent = "";
      return;
    }
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function setLiveStatus(status: string) {
    if (!liveStatus) return;
    const labels: Record<string, string> = {
      connected: "Realtime підключено",
      connecting: "Підключення…",
      reconnecting: "Перепідключення…",
      error: "Realtime тимчасово недоступний",
      disconnected: "Realtime відключено",
      idle: "Realtime очікує",
    };
    liveStatus.textContent = labels[status] ?? status;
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

  function switchTab(tab: ManagerTab, updateHash = true) {
    activeTab = tab;
    document.querySelectorAll<HTMLButtonElement>("[data-manager-tab]").forEach((button) => {
      const selected = button.dataset.managerTab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    for (const name of ["orders", "chats", "products", "nodes", "analytics"] as const) {
      setHidden(document.getElementById(`manager-pane-${name}`), name !== tab);
    }
    if (tab === "nodes") void refreshNodes();
    if (tab === "analytics") renderAnalytics();
    if (updateHash) {
      try {
        window.history.replaceState(null, "", `${window.location.pathname}#${tab}`);
      } catch {
        // ignore
      }
    }
  }

  function updateStats() {
    const newOrders = orders.filter((order) => order.status === "new").length;
    const lowStock = products.filter((product) => (Number(product.stock) || 0) <= 5).length;
    const unreadChats = conversations.reduce(
      (sum, convo) => sum + (Number(convo.unreadManager) || 0),
      0,
    );
    if (stats.orders) stats.orders.textContent = String(orders.length);
    if (stats.newOrders) stats.newOrders.textContent = String(newOrders);
    if (stats.chats) stats.chats.textContent = String(conversations.length);
    if (stats.lowStock) stats.lowStock.textContent = String(lowStock);

    if (tabCounts.orders) {
      tabCounts.orders.textContent = String(newOrders);
      tabCounts.orders.hidden = newOrders === 0;
    }
    if (tabCounts.chats) {
      tabCounts.chats.textContent = String(unreadChats);
      tabCounts.chats.hidden = unreadChats === 0;
    }
    if (tabCounts.products) {
      tabCounts.products.textContent = String(lowStock);
      tabCounts.products.hidden = lowStock === 0;
    }
    renderAnalytics();
  }

  /* ---------- Orders ---------- */

  function renderOrders() {
    const visible = orders.filter((order) =>
      orderFilterValue === "all" ? true : order.status === orderFilterValue,
    );
    ordersRoot.innerHTML = visible.map(orderCardHtml).join("");
    setHidden(ordersEmpty, visible.length > 0);
  }

  async function updateOrderStatus(orderId: string, status: string) {
    if (busyOrders.has(orderId)) return;
    if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) return;
    const order = orders.find((item) => item.id === orderId);
    if (!order) return;
    if (order.status === status) return;
    busyOrders.add(orderId);
    renderOrders();
    try {
      const now = new Date().toISOString();
      const history = Array.isArray(order.history) ? [...order.history] : [];
      history.push({ status, at: now, by: "manager" });
      const response = (await project.documents("orders").update(orderId, {
        status,
        updatedAt: now,
        history,
      })) as unknown as Doc<Order>;
      const updated: Order = {
        ...order,
        ...response.data,
        id: response.data.id || orderId,
        status,
        updatedAt: now,
        history,
      };
      upsertOrder(updated);
      renderOrders();
      updateStats();
      scheduleNodeRefresh();

      try {
        await project.realtime.set(`/order-status/${orderId}`, {
          orderId,
          customerId: order.customerId || order.userId || "",
          status,
          updatedAt: now,
        });
        nodeCache.set(`/order-status/${orderId}`, {
          exists: true,
          value: {
            orderId,
            customerId: order.customerId || order.userId || "",
            status,
            updatedAt: now,
          },
        });
      } catch (error) {
        console.warn("[ecoflow] order status node update failed", error);
        showToast("Замовлення оновлено, але live-статус не надіслано клієнту", {
          type: "error",
        });
      }
      if (activeTab === "nodes") renderNodes();
      showToast(
        `Замовлення ${order.orderNumber || orderNumberFromId(order.id)}: ${
          ORDER_STATUS_LABELS[status] ?? status
        }`,
      );
    } catch (error) {
      showToast(errorMessage(error), { type: "error" });
    } finally {
      busyOrders.delete(orderId);
      renderOrders();
    }
  }

  /* ---------- Chats ---------- */

  function conversationItemHtml(convo: Conversation): string {
    const cid = convo.customerId || convo.id;
    const active = cid === activeConversationId;
    const unread = Number(convo.unreadManager) || 0;
    const stampIso = convo.lastMessageAt || convo.updatedAt || convo.createdAt || "";
    return `
      <button
        class="conversation-item"
        type="button"
        data-conversation-id="${escapeHtml(cid)}"
        aria-current="${active ? "true" : "false"}"
      >
        <span class="conversation-item__top">
          <strong>${escapeHtml(convo.customerName || "Клієнт")}</strong>
          <time datetime="${escapeHtml(stampIso)}">${escapeHtml(shortStamp(stampIso))}</time>
        </span>
        <p>${escapeHtml(convo.lastMessage || "Немає повідомлень")}</p>
        ${unread > 0 ? `<span class="conversation-item__unread">${unread} нових</span>` : ""}
      </button>
    `;
  }

  function renderConversations() {
    conversationRoot.innerHTML = conversations.map(conversationItemHtml).join("");
    setHidden(conversationsEmpty, conversations.length > 0);
  }

  function activeConversation(): Conversation | null {
    if (!activeConversationId) return null;
    return (
      conversations.find(
        (convo) => (convo.customerId || convo.id) === activeConversationId,
      ) ?? null
    );
  }

  function activeMessages(): ChatMessage[] {
    if (!activeConversationId) return [];
    return messages
      .filter((message) => message.customerId === activeConversationId)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  function renderManagerChat() {
    const convo = activeConversation();
    if (!convo) {
      setHidden(chatCard, true);
      setHidden(chatEmpty, false);
      return;
    }
    setHidden(chatEmpty, true);
    setHidden(chatCard, false);
    const cid = convo.customerId || convo.id;
    if (chatTitle) chatTitle.textContent = convo.customerName || "Клієнт";
    if (chatEmail) chatEmail.textContent = convo.customerEmail || `ID: ${cid}`;

    const list = activeMessages();
    if (list.length === 0) {
      chatMessages!.innerHTML = `
        <div class="chat-empty">
          <h3>Повідомлень ще немає</h3>
          <p>Напишіть перше повідомлення клієнту — воно з'явиться в його чаті миттєво.</p>
        </div>
      `;
      return;
    }
    const nearBottom =
      chatMessages!.scrollHeight - chatMessages!.scrollTop - chatMessages!.clientHeight < 140;
    chatMessages!.innerHTML = list
      .map((message) => {
        const mine = message.senderRole === "manager";
        const sender = mine ? message.senderName || managerName : message.senderName || "Клієнт";
        return `
          <div class="msg ${mine ? "msg--me" : "msg--them"}" data-message-id="${escapeHtml(message.id)}">
            <div class="msg__bubble">${escapeHtml(message.text)}</div>
            <div class="msg__meta">${escapeHtml(sender)} · ${escapeHtml(formatTime(message.createdAt))}</div>
          </div>
        `;
      })
      .join("");
    if (nearBottom || list.length <= 1) {
      chatMessages!.scrollTop = chatMessages!.scrollHeight;
    }
  }

  function upsertConversation(incoming: Conversation) {
    const cid = incoming.customerId || incoming.id;
    const index = conversations.findIndex((convo) => (convo.customerId || convo.id) === cid);
    if (index >= 0) conversations[index] = { ...conversations[index], ...incoming };
    else conversations.push(incoming);
    conversations.sort((a, b) =>
      String(b.lastMessageAt || b.updatedAt || b.createdAt || "").localeCompare(
        String(a.lastMessageAt || a.updatedAt || a.createdAt || ""),
      ),
    );
  }

  function addOrUpdateMessage(incoming: ChatMessage) {
    if (!incoming || typeof incoming !== "object" || !incoming.text) return;
    const id =
      incoming.id ||
      `${incoming.senderId ?? "unknown"}:${incoming.createdAt ?? ""}:${incoming.text}`;
    const message = { ...incoming, id };
    const index = messages.findIndex((item) => item.id === id);
    if (index >= 0) messages[index] = { ...messages[index], ...message };
    else messages.push(message);
    const convo = conversations.find(
      (item) => (item.customerId || item.id) === message.customerId,
    );
    if (convo) {
      if (String(message.createdAt) >= String(convo.lastMessageAt || "")) {
        convo.lastMessage = message.text;
        convo.lastMessageAt = message.createdAt;
      }
      renderConversations();
    }
    if (activeConversationId === message.customerId) renderManagerChat();
    updateStats();
  }

  async function markConversationRead(cid: string) {
    const convo = conversations.find((item) => (item.customerId || item.id) === cid);
    if (!convo || (Number(convo.unreadManager) || 0) === 0) return;
    if (markingRead.has(cid)) return;
    markingRead.add(cid);
    convo.unreadManager = 0;
    renderConversations();
    updateStats();
    try {
      await project.documents("conversations").update(cid, { unreadManager: 0 });
    } catch (error) {
      console.warn("[ecoflow] failed to mark conversation read", error);
    } finally {
      markingRead.delete(cid);
    }
  }

  function selectConversation(cid: string) {
    activeConversationId = cid;
    renderConversations();
    renderManagerChat();
    if (document.visibilityState !== "hidden") void markConversationRead(cid);
  }

  function streamMessageFromEvent(event: any): ChatMessage | null {
    const payload = event?.data ?? {};
    const value = payload.value ?? payload;
    if (!value || typeof value !== "object" || !value.message) return null;
    const message = value.message as ChatMessage;
    if (!message.text || !message.customerId) return null;
    return message;
  }

  function handlePathEvent(event: any) {
    if (event?.eventType === "realtime.deleted") return;
    const message = streamMessageFromEvent(event);
    if (!message) return;
    const id = message.id || `${message.customerId}:${message.createdAt}:${message.text}`;
    if (seenStreamIds.has(id)) return;
    seenStreamIds.add(id);
    addOrUpdateMessage({ ...message, id });
    if (
      message.senderRole === "customer" &&
      activeConversationId === message.customerId &&
      document.visibilityState !== "hidden"
    ) {
      void markConversationRead(message.customerId);
    }
  }

  async function sendManagerMessage() {
    if (sending || !activeConversationId) return;
    const text = chatInputRoot.value.trim();
    if (!text) {
      chatInputRoot.focus();
      return;
    }
    const convo = activeConversation();
    if (!convo) return;
    const cid = activeConversationId;
    const now = new Date().toISOString();
    const messageId = makeMessageId();
    const message: ChatMessage = {
      id: messageId,
      conversationId: cid,
      customerId: cid,
      senderId: managerId,
      senderRole: "manager",
      senderName: managerName,
      text,
      createdAt: now,
    };

    sending = true;
    if (chatSend) chatSend.disabled = true;
    try {
      await project.documents("messages").create({ id: messageId, data: { ...message } });
      const convoUpdate = {
        lastMessage: text,
        lastMessageAt: now,
        unreadCustomer: (Number(convo.unreadCustomer) || 0) + 1,
        unreadManager: 0,
        updatedAt: now,
      };
      try {
        await project.documents("conversations").update(cid, convoUpdate);
        convo.lastMessage = text;
        convo.lastMessageAt = now;
        convo.unreadCustomer = convoUpdate.unreadCustomer;
        convo.unreadManager = 0;
        convo.updatedAt = now;
      } catch (error) {
        console.warn("[ecoflow] manager conversation update failed", error);
      }
      try {
        await project.realtime.set(`/chat/${cid}/stream`, {
          customerId: cid,
          message,
          updatedAt: now,
        });
        nodeCache.set(`/chat/${cid}/stream`, {
          exists: true,
          value: { customerId: cid, message, updatedAt: now },
        });
      } catch (error) {
        console.warn("[ecoflow] manager chat stream publish failed", error);
      }
      seenStreamIds.add(messageId);
      addOrUpdateMessage(message);
      renderConversations();
      renderManagerChat();
      if (activeTab === "nodes") renderNodes();
      chatInputRoot.value = "";
      chatInputRoot.style.height = "auto";
      chatInputRoot.focus();
    } catch (error) {
      showToast(errorMessage(error), { type: "error" });
    } finally {
      sending = false;
      if (chatSend) chatSend.disabled = false;
    }
  }

  /* ---------- Products & stock ---------- */

  function populateCategoryOptions() {
    const current = productCategoryRoot.value;
    productCategoryRoot.innerHTML = categories
      .map(
        (category) =>
          `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`,
      )
      .join("");
    if (current && categories.some((category) => category.id === current)) {
      productCategoryRoot.value = current;
    }
  }

  function populateImageOptions() {
    if (!imageOptions) return;
    const paths = new Set<string>(PRODUCT_IMAGE_FALLBACK);
    for (const product of products) {
      if (product.image) paths.add(assetUrl(product.image));
    }
    imageOptions.innerHTML = [...paths]
      .map((path) => `<option value="${escapeHtml(path)}"></option>`)
      .join("");
  }

  function renderProducts() {
    if (pendingProductRender) return;
    const active = document.activeElement;
    if (active && productsRoot.contains(active) && active.matches("[data-stock-input]")) {
      pendingProductRender = true;
      return;
    }
    setHidden(productsEmpty, products.length > 0);
    productsRoot.innerHTML = products
      .map((product) => {
        const stock = Math.max(0, Number(product.stock) || 0);
        const hasPlan = product.oldPrice && product.oldPrice > product.price;
        return `
          <tr data-stock-row="${escapeHtml(product.id)}">
            <td>
              <div class="stock-product">
                <img src="${escapeHtml(assetUrl(product.image))}" alt="" width="800" height="800" loading="lazy" decoding="async" />
                <div>
                  <strong>${escapeHtml(product.name)}</strong>
                  <span>${escapeHtml(product.sku)}${product.featured ? " · хіт" : ""}</span>
                </div>
              </div>
            </td>
            <td>${escapeHtml(product.category || "—")}</td>
            <td>
              <strong>${escapeHtml(formatUAH(product.price))}</strong>
              ${hasPlan ? `<div class="muted" style="font-size:0.76rem;text-decoration:line-through">${escapeHtml(formatUAH(product.oldPrice))}</div>` : ""}
            </td>
            <td>
              ${stockStatusBadge(stock)}
              <div class="cluster" style="--cluster-gap:0.4rem; margin-block-start:0.4rem">
                <label class="visually-hidden" for="stock-${escapeHtml(product.id)}">Залишок ${escapeHtml(product.name)}</label>
                <input
                  class="stock-input"
                  id="stock-${escapeHtml(product.id)}"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  step="1"
                  value="${stock}"
                  data-stock-input
                  data-product-id="${escapeHtml(product.id)}"
                />
                <button class="btn btn--dark btn--sm" type="button" data-stock-save="${escapeHtml(product.id)}" ${busyStock.has(product.id) ? "disabled" : ""}>Зберегти</button>
              </div>
            </td>
            <td>
              <div class="cluster" style="--cluster-gap:0.4rem">
                <button class="btn btn--outline btn--sm" type="button" data-product-edit="${escapeHtml(product.id)}">Редагувати</button>
                <button class="btn btn--danger btn--sm" type="button" data-product-delete="${escapeHtml(product.id)}">Видалити</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  function upsertProductLocal(product: Product) {
    const index = products.findIndex((item) => item.id === product.id);
    if (index >= 0) products[index] = { ...products[index], ...product };
    else products.push(product);
    products.sort((a, b) => a.name.localeCompare(b.name, "uk"));
  }

  async function syncStockNode(product: Product, stock: number) {
    const value = {
      productId: product.id,
      sku: product.sku,
      stock,
      status: stockStatusOf(stock),
      updatedAt: new Date().toISOString(),
    };
    try {
      const node = await project.realtime.set(`/stock/${product.id}`, value);
      nodeCache.set(`/stock/${product.id}`, {
        exists: true,
        value: node.value ?? value,
        version: node.version,
      });
    } catch (error) {
      console.warn("[ecoflow] stock node sync failed", error);
      showToast("Товар збережено, але live-вузол складу не оновлено", { type: "error" });
    }
  }

  function showProductAlert(message: string) {
    if (!productAlert) return;
    if (!message) {
      productAlert.hidden = true;
      productAlert.textContent = "";
      return;
    }
    productAlert.textContent = message;
    productAlert.hidden = false;
  }

  function formField(
    name: string,
  ): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null {
    return (productFormRoot.elements.namedItem(name) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null) ?? null;
  }

  function setFormValue(name: string, value: string) {
    const field = formField(name);
    if (!field) return;
    field.value = value;
  }

  function getFormValue(name: string): string {
    return (formField(name)?.value ?? "").trim();
  }

  function setProductSubmitBusy(busy: boolean) {
    productSaving = busy;
    if (productSubmit) productSubmit.disabled = busy;
    if (productSubmitLabel) {
      if (!productSubmitLabel.dataset.idleLabel) {
        productSubmitLabel.dataset.idleLabel = productSubmitLabel.textContent ?? "Зберегти товар";
      }
      productSubmitLabel.textContent = busy
        ? "Зберігаємо…"
        : productSubmitLabel.dataset.idleLabel;
    }
  }

  function openProductDialog(mode: ProductSubmitMode, product?: Product) {
    populateCategoryOptions();
    productFormRoot.reset();
    showProductAlert("");
    editingProductId = mode === "edit" && product ? product.id : null;
    slugTouched = Boolean(editingProductId);
    if (productDialogTitle) {
      productDialogTitle.textContent =
        mode === "edit" && product ? `Редагувати: ${product.name}` : "Новий товар";
    }
    if (mode === "edit" && product) {
      setFormValue("productId", product.id);
      setFormValue("name", product.name);
      setFormValue("slug", product.slug);
      setFormValue("sku", product.sku);
      setFormValue("categoryId", product.categoryId);
      setFormValue("image", assetUrl(product.image));
      setFormValue("price", String(product.price));
      setFormValue("oldPrice", product.oldPrice ? String(product.oldPrice) : "");
      setFormValue("stock", String(Number(product.stock) || 0));
      setFormValue("badge", product.badge ?? "");
      setFormValue("capacityWh", product.capacityWh ? String(product.capacityWh) : "");
      setFormValue("outputW", product.outputW ? String(product.outputW) : "");
      setFormValue("solarInputW", product.solarInputW ? String(product.solarInputW) : "");
      setFormValue("weightKg", product.weightKg ? String(product.weightKg) : "");
      setFormValue("warrantyMonths", product.warrantyMonths ? String(product.warrantyMonths) : "");
      setFormValue("rating", String(product.rating ?? 5));
      setFormValue("description", product.description ?? "");
      setFormValue(
        "features",
        Array.isArray(product.features) ? product.features.join("\n") : "",
      );
      const featured = formField("featured") as HTMLInputElement | null;
      if (featured) featured.checked = Boolean(product.featured);
    } else {
      setFormValue("productId", "");
      setFormValue("stock", "10");
      setFormValue("rating", "5");
      setFormValue("image", PRODUCT_IMAGE_FALLBACK[0]!);
      if (categories[0]) setFormValue("categoryId", categories[0].id);
    }
    if (!productDialogRoot.open) productDialogRoot.showModal();
    window.setTimeout(() => formField("name")?.focus(), 30);
  }

  function closeProductDialog() {
    if (productDialogRoot.open) productDialogRoot.close();
    editingProductId = null;
    slugTouched = false;
    setFormValue("productId", "");
    showProductAlert("");
  }

  function parseOptionalNumber(name: string): number | null {
    const raw = getFormValue(name);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  async function handleProductSubmit() {
    if (productSaving) return;
    showProductAlert("");
    if (!productFormRoot.reportValidity()) return;

    const name = getFormValue("name");
    const slug = getFormValue("slug").toLowerCase();
    const sku = getFormValue("sku");
    const categoryId = getFormValue("categoryId");
    const image = getFormValue("image");
    const description = getFormValue("description");
    const category = categories.find((item) => item.id === categoryId);

    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) {
      showProductAlert("Slug має містити лише малі латинські літери, цифри та дефіс.");
      formField("slug")?.focus();
      return;
    }
    if (!category) {
      showProductAlert("Оберіть категорію товару.");
      return;
    }
    const price = Math.round(Number(getFormValue("price")) || 0);
    if (price < 0) {
      showProductAlert("Ціна не може бути відʼємною.");
      return;
    }
    const rawStock = Number(getFormValue("stock"));
    if (!Number.isFinite(rawStock) || rawStock < 0) {
      showProductAlert("Вкажіть коректний залишок (0 або більше).");
      formField("stock")?.focus();
      return;
    }
    const stock = Math.floor(rawStock);
    const oldPriceRaw = parseOptionalNumber("oldPrice");
    const ratingRaw = parseOptionalNumber("rating");
    const rating = Math.min(5, Math.max(0, ratingRaw ?? 5));
    const features = getFormValue("features")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const warrantyRaw = parseOptionalNumber("warrantyMonths");
    const fields = {
      sku,
      name,
      slug,
      badge: getFormValue("badge") || null,
      image,
      price,
      oldPrice: oldPriceRaw && oldPriceRaw > 0 ? Math.round(oldPriceRaw) : null,
      stock,
      rating,
      inStock: stock > 0,
      outputW: parseOptionalNumber("outputW"),
      capacityWh: parseOptionalNumber("capacityWh"),
      solarInputW: parseOptionalNumber("solarInputW"),
      category: category.name,
      categoryId: category.id,
      currency: "UAH",
      featured: (formField("featured") as HTMLInputElement | null)?.checked ?? false,
      features,
      weightKg: parseOptionalNumber("weightKg"),
      warrantyMonths: warrantyRaw === null ? null : Math.round(warrantyRaw),
      description,
    };

    setProductSubmitBusy(true);
    try {
      if (editingProductId) {
        const existing = products.find((item) => item.id === editingProductId);
        if (!existing) throw new Error("Товар не знайдено в локальному списку.");
        const response = (await project.documents("products").update(editingProductId, {
          ...fields,
        })) as unknown as Doc<Product>;
        const updated: Product = {
          ...existing,
          ...fields,
          ...response.data,
          id: editingProductId,
        };
        upsertProductLocal(updated);
        await syncStockNode(updated, stock);
        populateImageOptions();
        renderProducts();
        updateStats();
        scheduleNodeRefresh();
        closeProductDialog();
        showToast(`Товар «${name}» оновлено`);
      } else {
        if (products.some((item) => item.id === slug || item.slug === slug)) {
          showProductAlert("Товар із таким slug/id уже існує. Змініть slug.");
          formField("slug")?.focus();
          return;
        }
        const data: Product = {
          ...fields,
          id: slug,
          reviewsCount: 0,
          createdAt: new Date().toISOString(),
        };
        await project.documents("products").create({ id: slug, data: { ...data } });
        upsertProductLocal(data);
        await syncStockNode(data, stock);
        populateImageOptions();
        renderProducts();
        updateStats();
        scheduleNodeRefresh();
        closeProductDialog();
        showToast(`Товар «${name}» додано в каталог`);
      }
    } catch (error) {
      showProductAlert(errorMessage(error));
    } finally {
      setProductSubmitBusy(false);
    }
  }

  function askConfirm(
    title: string,
    text: string,
    acceptLabel: string,
    action: () => void | Promise<void>,
  ) {
    pendingConfirmAction = action;
    confirmTitleRoot.textContent = title;
    confirmTextRoot.textContent = text;
    confirmAcceptRoot.textContent = acceptLabel;
    if (!confirmDialogRoot.open) confirmDialogRoot.showModal();
  }

  function closeConfirmDialog() {
    pendingConfirmAction = null;
    if (confirmDialogRoot.open) confirmDialogRoot.close();
  }

  async function acceptConfirmDialog() {
    const action = pendingConfirmAction;
    pendingConfirmAction = null;
    if (confirmDialogRoot.open) confirmDialogRoot.close();
    if (!action) return;
    try {
      await action();
    } catch (error) {
      showToast(errorMessage(error), { type: "error" });
    }
  }

  function deleteProduct(productId: string) {
    const product = products.find((item) => item.id === productId);
    if (!product) return;
    askConfirm(
      "Видалити товар?",
      `Документ products/${productId} («${product.name}») буде видалено безповоротно, а вузол /stock/${productId} очищено.`,
      "Видалити товар",
      async () => {
        try {
          await project.documents("products").delete(productId);
        } catch (error) {
          showToast(errorMessage(error), { type: "error" });
          return;
        }
        try {
          await project.realtime.delete(`/stock/${productId}`);
        } catch (error) {
          console.warn("[ecoflow] stock node cleanup failed", error);
        }
        nodeCache.delete(`/stock/${productId}`);
        products = products.filter((item) => item.id !== productId);
        populateImageOptions();
        renderProducts();
        updateStats();
        scheduleNodeRefresh();
        if (activeTab === "nodes") renderNodes();
        showToast(`Товар «${product.name}» видалено з каталогу`);
      },
    );
  }

  async function saveStock(productId: string) {
    if (busyStock.has(productId)) return;
    const product = products.find((item) => item.id === productId);
    if (!product) return;
    const input = productsRoot.querySelector<HTMLInputElement>(
      `[data-stock-input][data-product-id="${CSS.escape(productId)}"]`,
    );
    const raw = Number(input?.value);
    if (!Number.isFinite(raw) || raw < 0) {
      showToast("Вкажіть коректну кількість на складі (0 або більше)", { type: "error" });
      input?.focus();
      return;
    }
    const stock = Math.floor(raw);
    busyStock.add(productId);
    renderProducts();
    try {
      await project.documents("products").update(productId, {
        stock,
        inStock: stock > 0,
      });
      const target = products.find((item) => item.id === productId);
      if (target) {
        target.stock = stock;
        target.inStock = stock > 0;
      }
      await syncStockNode(product, stock);
      scheduleNodeRefresh();
      showToast(
        `${product.name}: ${stock} шт. · ${stockStatusLabel(stock)}. Магазин оновлено наживо.`,
      );
    } catch (error) {
      showToast(errorMessage(error), { type: "error" });
    } finally {
      busyStock.delete(productId);
      renderProducts();
      updateStats();
    }
  }

  /* ---------- Realtime nodes ---------- */

  function candidateNodePaths(): Array<{ path: string; label: string }> {
    const list: Array<{ path: string; label: string }> = [
      { path: "/store/banner", label: "Банер на головній" },
    ];
    for (const product of products) {
      list.push({ path: `/stock/${product.id}`, label: `Склад · ${product.name}` });
    }
    for (const order of orders.slice(0, 40)) {
      list.push({
        path: `/order-status/${order.id}`,
        label: `Статус · ${order.orderNumber || orderNumberFromId(order.id)}`,
      });
    }
    for (const convo of conversations) {
      const cid = convo.customerId || convo.id;
      list.push({ path: `/chat/${cid}/stream`, label: `Чат · ${convo.customerName || cid}` });
    }
    return list;
  }

  function setNodeStatus(message: string, state: "ok" | "error" | "none" = "none") {
    nodeStatusRoot.textContent = message;
    nodeStatusRoot.classList.toggle("is-ok", state === "ok");
    nodeStatusRoot.classList.toggle("is-error", state === "error");
  }

  function setNodeBusy(busy: boolean) {
    nodeBusy = busy;
    if (nodeLoadBtn) nodeLoadBtn.disabled = busy;
    if (nodeSaveBtn) nodeSaveBtn.disabled = busy;
    if (nodeDeleteBtn) nodeDeleteBtn.disabled = busy;
  }

  function renderNodes() {
    const candidates = candidateNodePaths();
    nodeListRoot.innerHTML = candidates
      .map((candidate) => {
        const cached = nodeCache.get(candidate.path);
        const exists = cached ? cached.exists : undefined;
        const preview =
          cached === undefined
            ? "Завантаження значення…"
            : !cached.exists
              ? "Вузол відсутній (null)"
              : JSON.stringify(cached.value, null, 2) ?? String(cached.value);
        const badge =
          cached === undefined
            ? `<span class="badge badge--neutral">…</span>`
            : cached.exists
              ? `<span class="badge badge--lime">v${cached.version ?? 1}</span>`
              : `<span class="badge badge--neutral">null</span>`;
        return `
          <article class="node-item ${exists === false ? "is-missing" : ""}" data-node-item="${escapeHtml(candidate.path)}">
            <div class="node-item__top">
              <div>
                <strong style="display:block;font-size:0.86rem">${escapeHtml(candidate.label)}</strong>
                <code>${escapeHtml(candidate.path)}</code>
              </div>
              ${badge}
            </div>
            <pre>${escapeHtml(preview)}</pre>
            <div class="cluster" style="--cluster-gap:0.4rem">
              <button class="btn btn--outline btn--sm" type="button" data-node-edit="${escapeHtml(candidate.path)}">Редагувати</button>
              <button class="btn btn--danger btn--sm" type="button" data-node-delete="${escapeHtml(candidate.path)}" ${exists === false ? "disabled" : ""}>Видалити</button>
            </div>
          </article>
        `;
      })
      .join("");
    setHidden(nodeListEmpty, candidates.length > 0);
  }

  async function refreshNodes() {
    const token = ++nodeFetchToken;
    const candidates = candidateNodePaths();
    renderNodes();
    const results = await Promise.allSettled(
      candidates.map(async (candidate) => {
        const node = await project.realtime.get(candidate.path);
        return { path: candidate.path, node };
      }),
    );
    if (token !== nodeFetchToken) return;
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      const { path, node } = result.value;
      nodeCache.set(path, {
        exists: node.exists !== false,
        value: node.exists === false ? null : node.value,
        version: node.version,
      });
    }
    renderNodes();
  }

  function scheduleNodeRefresh() {
    if (activeTab !== "nodes") return;
    if (nodeRefreshTimer !== null) return;
    nodeRefreshTimer = window.setTimeout(() => {
      nodeRefreshTimer = null;
      if (activeTab === "nodes") void refreshNodes();
    }, 450);
  }

  async function loadNodeIntoEditor(rawPath: string) {
    const path = normalizeNodePath(rawPath);
    if (!path) {
      setNodeStatus("Вкажіть шлях вузла.", "error");
      nodePathRoot.focus();
      return;
    }
    nodePathRoot.value = path;
    setNodeStatus("Завантажуємо вузол…", "none");
    try {
      const node = await project.realtime.get(path);
      nodeCache.set(path, {
        exists: node.exists !== false,
        value: node.exists === false ? null : node.value,
        version: node.version,
      });
      if (node.exists === false) {
        nodeValueRoot.value = "";
        setNodeStatus("Вузол відсутній (null). Можна створити новий значенням JSON.", "none");
      } else {
        nodeValueRoot.value = JSON.stringify(node.value, null, 2) ?? "null";
        setNodeStatus(`Вузол завантажено · версія ${node.version ?? 1}`, "ok");
      }
      renderNodes();
    } catch (error) {
      setNodeStatus(errorMessage(error), "error");
    }
  }

  async function saveNodeFromEditor() {
    if (nodeBusy) return;
    const path = normalizeNodePath(nodePathRoot.value);
    if (!path) {
      setNodeStatus("Вкажіть шлях вузла.", "error");
      nodePathRoot.focus();
      return;
    }
    let value: unknown;
    const raw = nodeValueRoot.value.trim();
    if (!raw) {
      setNodeStatus("Введіть JSON-значення вузла.", "error");
      nodeValueRoot.focus();
      return;
    }
    try {
      value = JSON.parse(raw);
    } catch (error) {
      setNodeStatus(`Некоректний JSON: ${errorMessage(error)}`, "error");
      nodeValueRoot.focus();
      return;
    }
    setNodeBusy(true);
    setNodeStatus("Зберігаємо вузол…", "none");
    try {
      const node = await project.realtime.set(path, value);
      nodeCache.set(path, {
        exists: true,
        value: node.value ?? value,
        version: node.version,
      });
      nodePathRoot.value = path;
      nodeValueRoot.value = JSON.stringify(node.value ?? value, null, 2) ?? raw;
      setNodeStatus(`Збережено · версія ${node.version ?? 1}`, "ok");
      showToast(`Вузол ${path} оновлено`);
      if (path.startsWith("/stock/")) {
        const productId = path.slice("/stock/".length);
        const stock = Number((value as { stock?: unknown } | null)?.stock);
        const product = products.find((item) => item.id === productId);
        if (product && Number.isFinite(stock)) {
          product.stock = Math.max(0, Math.floor(stock));
          product.inStock = product.stock > 0;
          renderProducts();
          updateStats();
        }
      }
      renderNodes();
    } catch (error) {
      setNodeStatus(errorMessage(error), "error");
    } finally {
      setNodeBusy(false);
    }
  }

  function deleteNode(path: string) {
    const normalized = normalizeNodePath(path);
    if (!normalized) {
      setNodeStatus("Вкажіть шлях вузла.", "error");
      return;
    }
    askConfirm(
      "Видалити вузол?",
      `Вузол ${normalized} буде видалено (null). Підписники отримають realtime.deleted.`,
      "Видалити вузол",
      async () => {
        setNodeBusy(true);
        try {
          await project.realtime.delete(normalized);
          nodeCache.set(normalized, { exists: false, value: null });
          setNodeStatus(`Вузол ${normalized} видалено.`, "ok");
          renderNodes();
          showToast(`Вузол ${normalized} видалено`);
        } catch (error) {
          setNodeStatus(errorMessage(error), "error");
        } finally {
          setNodeBusy(false);
        }
      },
    );
  }

  /* ---------- Analytics ---------- */

  function renderAnalytics() {
    const validOrders = orders.filter((order) => order.status !== "cancelled");
    const revenue = validOrders.reduce((sum, order) => sum + (Number(order.total) || 0), 0);
    const avgCheck = validOrders.length > 0 ? revenue / validOrders.length : 0;
    const delivered = orders.filter((order) => order.status === "delivered").length;
    const deliveryRate = orders.length > 0 ? Math.round((delivered / orders.length) * 100) : 0;
    const newOrders = orders.filter((order) => order.status === "new").length;
    const totalStockUnits = products.reduce((sum, product) => sum + (Number(product.stock) || 0), 0);
    const lowStockProducts = products
      .filter((product) => (Number(product.stock) || 0) <= 5)
      .sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));

    const statusCounts = ORDER_STATUSES.map((status) => ({
      status,
      count: orders.filter((order) => order.status === status).length,
    }));
    const maxStatusCount = Math.max(1, ...statusCounts.map((entry) => entry.count));

    const productById = new Map(products.map((product) => [product.id, product]));
    const productBySku = new Map(products.map((product) => [product.sku, product]));
    const categoryTotals = new Map<string, { revenue: number; units: number; orders: number }>();
    const productTotals = new Map<
      string,
      { name: string; units: number; revenue: number; image?: string }
    >();

    for (const order of validOrders) {
      const items: OrderItem[] = Array.isArray(order.items) ? order.items : [];
      const categoriesInOrder = new Set<string>();
      for (const item of items) {
        const product =
          (item.productId ? productById.get(item.productId) : undefined) ||
          productBySku.get(item.sku);
        const categoryName =
          product?.category ||
          categories.find((category) => category.id === product?.categoryId)?.name ||
          "Інше";
        const lineRevenue = (Number(item.price) || 0) * (Number(item.qty) || 0);
        const units = Number(item.qty) || 0;
        const cat = categoryTotals.get(categoryName) ?? { revenue: 0, units: 0, orders: 0 };
        cat.revenue += lineRevenue;
        cat.units += units;
        if (!categoriesInOrder.has(categoryName)) {
          cat.orders += 1;
          categoriesInOrder.add(categoryName);
        }
        categoryTotals.set(categoryName, cat);

        const key = item.productId || item.sku || item.name;
        const prod = productTotals.get(key) ?? {
          name: item.name,
          units: 0,
          revenue: 0,
          image: item.image || product?.image,
        };
        prod.name = item.name || prod.name;
        prod.units += units;
        prod.revenue += lineRevenue;
        if (!prod.image && (item.image || product?.image)) prod.image = item.image || product?.image;
        productTotals.set(key, prod);
      }
    }

    const categoryList = [...categoryTotals.entries()]
      .map(([name, value]) => ({ name, ...value }))
      .sort((a, b) => b.revenue - a.revenue);
    const maxCategoryRevenue = Math.max(1, ...categoryList.map((entry) => entry.revenue));
    const topProducts = [...productTotals.values()]
      .sort((a, b) => b.revenue - a.revenue || b.units - a.units)
      .slice(0, 6);

    analyticsRoot.innerHTML = `
      <div class="stat-grid">
        <div class="kpi-card">
          <span>Виручка (без скасованих)</span>
          <strong>${escapeHtml(formatUAH(revenue))}</strong>
          <small>${validOrders.length} активних замовлень</small>
        </div>
        <div class="kpi-card">
          <span>Середній чек</span>
          <strong>${escapeHtml(formatUAH(avgCheck))}</strong>
          <small>по активних замовленнях</small>
        </div>
        <div class="kpi-card">
          <span>Доставлено</span>
          <strong>${delivered} / ${orders.length}</strong>
          <small>${deliveryRate}% усіх замовлень</small>
        </div>
        <div class="kpi-card">
          <span>Нові замовлення</span>
          <strong>${newOrders}</strong>
          <small>очікують обробки менеджером</small>
        </div>
        <div class="kpi-card">
          <span>Каталог</span>
          <strong>${products.length}</strong>
          <small>${totalStockUnits} шт. на складі</small>
        </div>
        <div class="kpi-card">
          <span>Підтримка</span>
          <strong>${messages.length}</strong>
          <small>повідомлень · ${conversations.length} діалогів</small>
        </div>
      </div>

      <div class="analytics-grid">
        <section class="panel panel--padded" aria-labelledby="analytics-statuses-title">
          <div class="panel-title">
            <h3 id="analytics-statuses-title" style="font-size:1.05rem">Замовлення за статусами</h3>
            <span class="badge badge--neutral">${orders.length} всього</span>
          </div>
          <div class="chart-list">
            ${statusCounts
              .map(
                (entry) => `
                  <div class="chart-row">
                    <div class="chart-row__head">
                      <span>${escapeHtml(ORDER_STATUS_LABELS[entry.status] ?? entry.status)}</span>
                      <strong>${entry.count}</strong>
                    </div>
                    <div class="chart-track" role="img" aria-label="${escapeHtml(
                      ORDER_STATUS_LABELS[entry.status] ?? entry.status,
                    )}: ${entry.count}">
                      <div class="chart-fill" style="inline-size:${Math.round(
                        (entry.count / maxStatusCount) * 100,
                      )}%"></div>
                    </div>
                  </div>
                `,
              )
              .join("")}
          </div>
        </section>

        <section class="panel panel--padded" aria-labelledby="analytics-categories-title">
          <div class="panel-title">
            <h3 id="analytics-categories-title" style="font-size:1.05rem">Виручка за категоріями</h3>
            <span class="badge badge--neutral">${escapeHtml(formatUAH(revenue))}</span>
          </div>
          ${
            categoryList.length === 0
              ? `<p class="muted" style="font-size:0.88rem">Ще немає активних замовлень для розрахунку.</p>`
              : `<div class="chart-list">
                  ${categoryList
                    .map(
                      (entry) => `
                        <div class="chart-row">
                          <div class="chart-row__head">
                            <span>${escapeHtml(entry.name)} · ${entry.units} шт.</span>
                            <strong>${escapeHtml(formatUAH(entry.revenue))}</strong>
                          </div>
                          <div class="chart-track" role="img" aria-label="${escapeHtml(entry.name)}: ${escapeHtml(
                            formatUAH(entry.revenue),
                          )}">
                            <div class="chart-fill" style="inline-size:${Math.round(
                              (entry.revenue / maxCategoryRevenue) * 100,
                            )}%"></div>
                          </div>
                        </div>
                      `,
                    )
                    .join("")}
                </div>`
          }
        </section>

        <section class="panel panel--padded" aria-labelledby="analytics-top-title">
          <div class="panel-title">
            <h3 id="analytics-top-title" style="font-size:1.05rem">Топ товарів за виручкою</h3>
          </div>
          ${
            topProducts.length === 0
              ? `<p class="muted" style="font-size:0.88rem">Топ зʼявиться після перших замовлень.</p>`
              : `<div class="stock-table-wrap">
                  <table class="analytics-table">
                    <thead>
                      <tr><th scope="col">Товар</th><th scope="col">Продано</th><th scope="col">Виручка</th></tr>
                    </thead>
                    <tbody>
                      ${topProducts
                        .map(
                          (product) => `
                            <tr>
                              <td>
                                <div class="stock-product">
                                  ${
                                    product.image
                                      ? `<img src="${escapeHtml(assetUrl(product.image))}" alt="" width="800" height="800" loading="lazy" decoding="async" />`
                                      : ""
                                  }
                                  <strong>${escapeHtml(product.name)}</strong>
                                </div>
                              </td>
                              <td>${product.units} шт.</td>
                              <td><strong>${escapeHtml(formatUAH(product.revenue))}</strong></td>
                            </tr>
                          `,
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>`
          }
        </section>

        <section class="panel panel--padded" aria-labelledby="analytics-low-stock-title">
          <div class="panel-title">
            <h3 id="analytics-low-stock-title" style="font-size:1.05rem">Залишки потребують уваги</h3>
            <span class="badge ${lowStockProducts.length > 0 ? "badge--amber" : "badge--lime"}">${lowStockProducts.length} позицій</span>
          </div>
          ${
            lowStockProducts.length === 0
              ? `<p class="muted" style="font-size:0.88rem">Усі товари мають достатній залишок (понад 5 шт.).</p>`
              : `<table class="analytics-table">
                  <thead>
                    <tr><th scope="col">Товар</th><th scope="col">Залишок</th></tr>
                  </thead>
                  <tbody>
                    ${lowStockProducts
                      .slice(0, 8)
                      .map(
                        (product) => `
                          <tr>
                            <td>${escapeHtml(product.name)} <span class="muted">· ${escapeHtml(product.sku)}</span></td>
                            <td>${stockStatusBadge(Number(product.stock) || 0)} <strong>${Number(product.stock) || 0} шт.</strong></td>
                          </tr>
                        `,
                      )
                      .join("")}
                  </tbody>
                </table>`
          }
        </section>
      </div>
    `;
  }

  /* ---------- Realtime events ---------- */

  function handleDocumentEvent(collection: string, event: any) {
    const payload = event?.data ?? {};
    const operation = payload.operation ?? String(event?.eventType ?? "").replace("document.", "");
    if (operation === "deleted") {
      const id = payload.documentId ?? payload.previousDocument?.id;
      if (!id) return;
      if (collection === "orders") {
        orders = orders.filter((order) => order.id !== id);
        renderOrders();
        scheduleNodeRefresh();
      } else if (collection === "messages") {
        messages = messages.filter((message) => message.id !== id);
        renderManagerChat();
      } else if (collection === "conversations") {
        conversations = conversations.filter(
          (convo) => (convo.customerId || convo.id) !== id && convo.id !== id,
        );
        renderConversations();
        if (activeConversationId === id) {
          activeConversationId = null;
          renderManagerChat();
        }
        scheduleNodeRefresh();
      } else if (collection === "products") {
        products = products.filter((product) => product.id !== id);
        populateImageOptions();
        renderProducts();
        scheduleNodeRefresh();
      }
      updateStats();
      if (activeTab === "nodes") renderNodes();
      return;
    }
    const doc = payload.document;
    if (!doc || typeof doc !== "object") return;
    const data = (doc.data && typeof doc.data === "object" ? doc.data : doc) as Record<
      string,
      unknown
    >;
    const id = (data.id as string | undefined) || doc.id || payload.documentId || "";

    if (collection === "orders") {
      if (!id) return;
      upsertOrder({ ...(data as unknown as Order), id });
      renderOrders();
      updateStats();
      scheduleNodeRefresh();
    } else if (collection === "conversations") {
      const convo = { ...(data as unknown as Conversation), id };
      upsertConversation(convo);
      renderConversations();
      if (
        activeConversationId &&
        (convo.customerId || convo.id) === activeConversationId &&
        document.visibilityState !== "hidden"
      ) {
        void markConversationRead(activeConversationId);
      }
      renderManagerChat();
      updateStats();
      scheduleNodeRefresh();
    } else if (collection === "messages") {
      if (!id) return;
      const message = { ...(data as unknown as ChatMessage), id };
      addOrUpdateMessage(message);
      if (
        message.senderRole === "customer" &&
        activeConversationId === message.customerId &&
        document.visibilityState !== "hidden"
      ) {
        void markConversationRead(message.customerId);
      }
    } else if (collection === "products") {
      if (!id) return;
      upsertProductLocal({ ...(data as unknown as Product), id });
      populateImageOptions();
      renderProducts();
      updateStats();
      scheduleNodeRefresh();
    }
  }

  async function setupRealtime(token: number) {
    closeRealtime();
    const socketToken = wsToken;
    if (token !== viewToken) return;
    let client;
    try {
      client = openRealtime({ reconnect: true });
    } catch {
      setLiveStatus("error");
      return;
    }
    ws = client;
    client.onStatus((status) => {
      if (socketToken === wsToken) setLiveStatus(status);
    });
    try {
      await client.connect();
      if (socketToken !== wsToken || token !== viewToken) {
        client.disconnect();
        return;
      }
      for (const collection of ["orders", "conversations", "messages", "products"]) {
        try {
          await client.subscribeCollection(collection, {
            onEvent(event) {
              if (socketToken !== wsToken) return;
              handleDocumentEvent(collection, event);
            },
          });
        } catch (error) {
          console.warn(`[ecoflow] manager subscribe ${collection} failed`, error);
        }
      }
      try {
        await client.subscribePath("/chat", {
          onEvent(event) {
            if (socketToken !== wsToken) return;
            handlePathEvent(event);
          },
        });
      } catch (error) {
        console.warn("[ecoflow] manager subscribe /chat failed", error);
      }
      for (const product of products) {
        if (socketToken !== wsToken || token !== viewToken) return;
        try {
          await client.subscribePath(`/stock/${product.id}`, {
            onSnapshot(snapshot) {
              if (socketToken !== wsToken || !snapshot.exists) return;
              const stock = Number((snapshot.value as { stock?: unknown } | null)?.stock);
              if (!Number.isFinite(stock)) return;
              const target = products.find((item) => item.id === product.id);
              if (!target) return;
              target.stock = Math.max(0, Math.floor(stock));
              target.inStock = target.stock > 0;
              updateStats();
              renderProducts();
            },
            onEvent(event) {
              if (socketToken !== wsToken || event.eventType === "realtime.deleted") return;
              const value = (event.data?.value ?? event.data) as { stock?: unknown } | null;
              const stock = Number(value?.stock);
              if (!Number.isFinite(stock)) return;
              const target = products.find((item) => item.id === product.id);
              if (!target) return;
              target.stock = Math.max(0, Math.floor(stock));
              target.inStock = target.stock > 0;
              updateStats();
              renderProducts();
            },
          });
        } catch (error) {
          console.warn("[ecoflow] manager stock subscribe failed", product.id, error);
        }
      }
    } catch (error) {
      console.warn("[ecoflow] manager realtime connect failed", error);
      if (socketToken === wsToken) setLiveStatus("error");
    }
  }

  function upsertOrder(incoming: Order) {
    const index = orders.findIndex((order) => order.id === incoming.id);
    if (index >= 0) orders[index] = { ...orders[index], ...incoming };
    else orders.push(incoming);
    orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  function bindEvents() {
    if (listenersBound) return;
    listenersBound = true;

    document.querySelectorAll<HTMLButtonElement>("[data-manager-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        switchTab((button.dataset.managerTab as ManagerTab) ?? "orders");
      });
      button.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const order: ManagerTab[] = ["orders", "chats", "products", "nodes", "analytics"];
        const current = order.indexOf((button.dataset.managerTab as ManagerTab) ?? "orders");
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const next = order[(current + delta + order.length) % order.length]!;
        switchTab(next);
        document.querySelector<HTMLButtonElement>(`[data-manager-tab="${next}"]`)?.focus();
      });
    });

    orderFilter?.addEventListener("change", () => {
      orderFilterValue = orderFilter.value;
      renderOrders();
    });

    ordersRoot.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      const nextButton = target?.closest<HTMLButtonElement>("[data-order-next]");
      if (nextButton) {
        event.preventDefault();
        const orderId = nextButton.dataset.orderNext ?? "";
        const next = nextButton.dataset.nextStatus ?? "";
        if (orderId && next) void updateOrderStatus(orderId, next);
        return;
      }
      const chatLink = target?.closest<HTMLElement>("[data-open-chat]");
      if (chatLink) {
        const cid = chatLink.dataset.openChat ?? "";
        if (cid) {
          event.preventDefault();
          switchTab("chats");
          if (conversations.some((convo) => (convo.customerId || convo.id) === cid)) {
            selectConversation(cid);
          }
        }
      }
    });

    ordersRoot.addEventListener("change", (event) => {
      const select = event.target as HTMLSelectElement | null;
      if (!select?.matches("[data-order-status]")) return;
      const orderId = select.dataset.orderStatus ?? "";
      if (orderId && select.value) void updateOrderStatus(orderId, select.value);
    });

    conversationRoot.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      const button = target?.closest<HTMLButtonElement>("[data-conversation-id]");
      if (!button) return;
      const cid = button.dataset.conversationId ?? "";
      if (cid) selectConversation(cid);
    });

    chatFormRoot.addEventListener("submit", (event) => {
      event.preventDefault();
      void sendManagerMessage();
    });

    chatInputRoot.addEventListener("input", () => {
      chatInputRoot.style.height = "auto";
      chatInputRoot.style.height = `${Math.min(chatInputRoot.scrollHeight, 140)}px`;
    });

    chatInputRoot.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        chatFormRoot.requestSubmit();
      }
    });

    document.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const addProduct = target.closest<HTMLElement>("[data-product-new]");
      if (addProduct) {
        event.preventDefault();
        openProductDialog("new");
        return;
      }
      const closeProduct = target.closest<HTMLElement>("[data-product-dialog-close]");
      if (closeProduct) {
        event.preventDefault();
        closeProductDialog();
        return;
      }
      const confirmCancel = target.closest<HTMLElement>("[data-confirm-cancel]");
      if (confirmCancel) {
        event.preventDefault();
        closeConfirmDialog();
      }
    });

    productDialogRoot.addEventListener("click", (event) => {
      if (event.target === productDialogRoot) closeProductDialog();
    });
    confirmDialogRoot.addEventListener("click", (event) => {
      if (event.target === confirmDialogRoot) closeConfirmDialog();
    });

    productFormRoot.addEventListener("submit", (event) => {
      event.preventDefault();
      void handleProductSubmit();
    });

    const slugField = formField("slug");
    const nameField = formField("name");
    slugField?.addEventListener("input", () => {
      slugTouched = true;
    });
    nameField?.addEventListener("input", () => {
      if (editingProductId || slugTouched) return;
      const slugPreview = nameField.value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64);
      if (slugField) slugField.value = slugPreview;
    });

    confirmAcceptRoot.addEventListener("click", () => {
      void acceptConfirmDialog();
    });

    productsRoot.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const stockButton = target.closest<HTMLButtonElement>("[data-stock-save]");
      if (stockButton) {
        const id = stockButton.dataset.stockSave ?? "";
        if (id) void saveStock(id);
        return;
      }
      const editButton = target.closest<HTMLButtonElement>("[data-product-edit]");
      if (editButton) {
        const id = editButton.dataset.productEdit ?? "";
        const product = products.find((item) => item.id === id);
        if (product) openProductDialog("edit", product);
        return;
      }
      const deleteButton = target.closest<HTMLButtonElement>("[data-product-delete]");
      if (deleteButton) {
        const id = deleteButton.dataset.productDelete ?? "";
        if (id) deleteProduct(id);
      }
    });

    productsRoot.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const input = event.target as HTMLElement | null;
      if (!input?.matches("[data-stock-input]")) return;
      event.preventDefault();
      const id = (input as HTMLInputElement).dataset.productId ?? "";
      if (id) void saveStock(id);
    });

    productsRoot.addEventListener("focusout", () => {
      if (!pendingProductRender) return;
      pendingProductRender = false;
      window.setTimeout(() => {
        renderProducts();
        updateStats();
      }, 0);
    });

    nodeListRoot.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const editButton = target.closest<HTMLButtonElement>("[data-node-edit]");
      if (editButton) {
        const path = editButton.dataset.nodeEdit ?? "";
        if (path) void loadNodeIntoEditor(path);
        return;
      }
      const deleteButton = target.closest<HTMLButtonElement>("[data-node-delete]");
      if (deleteButton) {
        const path = deleteButton.dataset.nodeDelete ?? "";
        if (path) deleteNode(path);
      }
    });

    nodeLoadBtn?.addEventListener("click", () => {
      void loadNodeIntoEditor(nodePathRoot.value);
    });
    nodeSaveBtn?.addEventListener("click", () => {
      void saveNodeFromEditor();
    });
    nodeDeleteBtn?.addEventListener("click", () => {
      const path = normalizeNodePath(nodePathRoot.value);
      if (!path) {
        setNodeStatus("Вкажіть шлях вузла.", "error");
        return;
      }
      deleteNode(path);
    });
    nodeRefreshBtn?.addEventListener("click", () => {
      void refreshNodes();
    });

    window.addEventListener("ecoflow:auth", () => {
      void boot();
    });

    window.addEventListener("hashchange", () => {
      const hash = window.location.hash.replace("#", "");
      if (
        hash === "orders" ||
        hash === "chats" ||
        hash === "products" ||
        hash === "nodes" ||
        hash === "analytics"
      ) {
        switchTab(hash, false);
      }
    });
  }

  async function loadData(token: number) {
    const [ordersRes, conversationsRes, messagesRes, productsRes, categoriesRes] =
      await Promise.all([
        project.documents("orders").list({ limit: 100 }),
        project.documents("conversations").list({ limit: 100 }),
        project.documents("messages").list({ limit: 100 }),
        project.documents("products").list({ limit: 100 }),
        project.documents("categories").list({ limit: 100 }),
      ]);
    if (token !== viewToken) return;

    orders = mapDocs<Order>(ordersRes.documents).sort((a, b) =>
      String(b.createdAt).localeCompare(String(a.createdAt)),
    );
    conversations = mapDocs<Conversation>(conversationsRes.documents).sort((a, b) =>
      String(b.lastMessageAt || b.updatedAt || b.createdAt || "").localeCompare(
        String(a.lastMessageAt || a.updatedAt || a.createdAt || ""),
      ),
    );
    messages = mapDocs<ChatMessage>(messagesRes.documents).sort((a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt)),
    );
    products = mapDocs<Product>(productsRes.documents).sort((a, b) =>
      a.name.localeCompare(b.name, "uk"),
    );
    categories = mapDocs<Category>(categoriesRes.documents).sort(
      (a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99),
    );
  }

  async function boot() {
    const token = ++viewToken;
    closeRealtime();
    activeConversationId = null;
    setError("");
    const session = getSession();
    if (!session) {
      showOnly(gate);
      return;
    }
    if (!isManager()) {
      showOnly(denied);
      return;
    }
    managerId = session.user.id;
    managerName = sessionDisplayName(session) || "Менеджер EcoFlow";
    showOnly(loading);
    try {
      await loadData(token);
    } catch (error) {
      if (token !== viewToken) return;
      console.error("[ecoflow] manager data load failed", error);
      setError(errorMessage(error));
      orders = [];
      conversations = [];
      messages = [];
      products = [];
      categories = [];
    }
    if (token !== viewToken) return;

    populateCategoryOptions();
    populateImageOptions();
    renderOrders();
    renderConversations();
    renderProducts();
    renderManagerChat();
    updateStats();
    const hash = window.location.hash.replace("#", "");
    const initialTab: ManagerTab =
      hash === "chats" || hash === "products" || hash === "nodes" || hash === "analytics"
        ? hash
        : "orders";
    switchTab(initialTab, false);
    showOnly(app);
    void setupRealtime(token);
  }

  bindEvents();
  void boot();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initManagerPage);
  } else {
    initManagerPage();
  }
}
