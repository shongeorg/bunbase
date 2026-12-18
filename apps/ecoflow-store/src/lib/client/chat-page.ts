import { errorMessage, escapeHtml, formatTime } from "../format";
import type { ChatMessage, Conversation, Doc } from "../types";
import { openRealtime, project } from "./bunbase";
import { ensureCustomerProfile, type SessionUserLike } from "./customer";
import { getSession, isManager, sessionDisplayName } from "./session";
import { showToast } from "./toast";

function setHidden(el: Element | null, hidden: boolean) {
  if (!el) return;
  if (hidden) el.setAttribute("hidden", "");
  else el.removeAttribute("hidden");
}

const EMPTY_CHAT_HTML = `
  <div class="chat-empty">
    <span class="empty-state__icon" aria-hidden="true">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 5h16v11H9l-5 4V5Z"/><path d="M8 9h8M8 12h5"/>
      </svg>
    </span>
    <h3>Почніть розмову</h3>
    <p>Напишіть питання про товар, доставку чи оплату — менеджер відповість тут у реальному часі.</p>
  </div>
`;

function initChatPage() {
  const gate = document.getElementById("chat-gate");
  const managerNote = document.getElementById("chat-manager");
  const loading = document.getElementById("chat-loading");
  const app = document.getElementById("chat-app");
  const messagesEl = document.getElementById("chat-messages");
  const form = document.getElementById("chat-form") as HTMLFormElement | null;
  const input = document.getElementById("chat-input") as HTMLTextAreaElement | null;
  const sendButton = document.getElementById("chat-send") as HTMLButtonElement | null;
  const connectionStatus = document.getElementById("chat-connection-status");
  if (!messagesEl || !form || !input) return;

  let viewToken = 0;
  let activeUserId = "";
  let profileName = "Клієнт";
  let conversation: Conversation | null = null;
  let messages: ChatMessage[] = [];
  let ws: ReturnType<typeof openRealtime> | null = null;
  let wsToken = 0;
  let sending = false;

  function showOnly(section: Element | null) {
    for (const el of [gate, managerNote, loading, app]) setHidden(el, el !== section);
  }

  function setConnectionStatus(status: string) {
    if (!connectionStatus) return;
    const labels: Record<string, string> = {
      connected: "На зв'язку · realtime",
      connecting: "Підключення…",
      reconnecting: "Перепідключення…",
      error: "Realtime тимчасово недоступний",
      disconnected: "З'єднання закрито",
      idle: "Очікування",
    };
    connectionStatus.textContent = labels[status] ?? status;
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

  function scrollToBottom() {
    messagesEl!.scrollTop = messagesEl!.scrollHeight;
  }

  function renderMessages() {
    if (messages.length === 0) {
      messagesEl!.innerHTML = EMPTY_CHAT_HTML;
      return;
    }
    messagesEl!.innerHTML = messages
      .map((message) => {
        const mine = message.senderRole === "customer";
        const sender =
          message.senderRole === "manager" ? message.senderName || "Менеджер EcoFlow" : "Ви";
        return `
          <div class="msg ${mine ? "msg--me" : "msg--them"}" data-message-id="${escapeHtml(message.id)}">
            <div class="msg__bubble">${escapeHtml(message.text)}</div>
            <div class="msg__meta">${escapeHtml(sender)} · ${escapeHtml(formatTime(message.createdAt))}</div>
          </div>
        `;
      })
      .join("");
    scrollToBottom();
  }

  function addMessage(incoming: ChatMessage) {
    if (!incoming || typeof incoming !== "object" || !incoming.text) return;
    const id = incoming.id || `${incoming.senderId ?? "unknown"}:${incoming.createdAt ?? ""}:${incoming.text}`;
    if (messages.some((message) => message.id === id)) return;
    messages.push({ ...incoming, id });
    messages.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const isAtBottom =
      messagesEl!.scrollHeight - messagesEl!.scrollTop - messagesEl!.clientHeight < 120;
    renderMessages();
    if (!isAtBottom) scrollToBottom();
  }

  function streamMessage(value: unknown): ChatMessage | null {
    if (!value || typeof value !== "object") return null;
    const payload = value as { message?: ChatMessage | null; customerId?: string };
    if (!payload.message) return null;
    if (payload.customerId && payload.customerId !== activeUserId) return null;
    return payload.message;
  }

  async function ensureConversation(user: SessionUserLike, name: string): Promise<Conversation> {
    let existing: Conversation | null = null;
    try {
      const doc = (await project.documents("conversations").get(user.id)) as unknown as Doc<Conversation>;
      existing = { ...doc.data, id: doc.data.id || doc.id };
    } catch (error) {
      const status = (error as { status?: number })?.status;
      if (status !== 404) throw error;
    }
    if (!existing) {
      const now = new Date().toISOString();
      const data: Conversation = {
        id: user.id,
        customerId: user.id,
        customerName: name,
        customerEmail: user.email,
        subject: "Чат з підтримкою",
        lastMessage: "",
        lastMessageAt: now,
        unreadManager: 0,
        unreadCustomer: 0,
        createdAt: now,
        updatedAt: now,
      };
      try {
        const created = (await project.documents("conversations").create({
          id: user.id,
          data: { ...data },
        })) as unknown as Doc<Conversation>;
        existing = { ...created.data, id: created.data.id || created.id };
      } catch (error) {
        const status = (error as { status?: number })?.status;
        if (status === 409) {
          const doc = (await project.documents("conversations").get(user.id)) as unknown as Doc<Conversation>;
          existing = { ...doc.data, id: doc.data.id || doc.id };
        } else {
          throw error;
        }
      }
    }
    // Make sure the realtime chat stream node exists so the customer can subscribe
    // to it before the first message is sent (chat read rules inspect the node value).
    try {
      await project.realtime.set(`/chat/${user.id}/stream`, {
        customerId: user.id,
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.warn("[ecoflow] could not initialize chat stream node", error);
    }
    return existing;
  }

  async function loadMessages(userId: string): Promise<ChatMessage[]> {
    const result = await project.documents("messages").list({ limit: 100 });
    const docs = result.documents as unknown as Doc<ChatMessage>[];
    return docs
      .map((doc) => ({ ...doc.data, id: doc.data.id || doc.id }))
      .filter((message) => message.customerId === userId)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  async function connectStream(userId: string) {
    closeRealtime();
    const token = wsToken;
    let client;
    try {
      client = openRealtime({ reconnect: true });
    } catch {
      setConnectionStatus("error");
      return;
    }
    ws = client;
    client.onStatus((status) => {
      if (token === wsToken) setConnectionStatus(status);
    });
    try {
      await client.connect();
      if (token !== wsToken || activeUserId !== userId) {
        client.disconnect();
        return;
      }
      await client.subscribePath(`/chat/${userId}/stream`, {
        onSnapshot(snapshot) {
          if (token !== wsToken || !snapshot.exists) return;
          const message = streamMessage(snapshot.value);
          if (message) addMessage(message);
        },
        onEvent(event) {
          if (token !== wsToken) return;
          const message = streamMessage(event.data?.value ?? event.data);
          if (message) addMessage(message);
        },
      });
    } catch (error) {
      console.warn("[ecoflow] chat stream subscription failed", error);
      if (token === wsToken) setConnectionStatus("error");
    }
  }

  function setSending(value: boolean) {
    sending = value;
    if (!sendButton) return;
    sendButton.disabled = value;
    const label = sendButton.querySelector<HTMLElement>("[data-send-label]");
    if (label) {
      if (!sendButton.dataset.idleLabel) sendButton.dataset.idleLabel = label.textContent ?? "Надіслати";
      label.textContent = value ? "Надсилаємо…" : sendButton.dataset.idleLabel;
    }
  }

  async function prepare() {
    const token = ++viewToken;
    closeRealtime();
    activeUserId = "";
    conversation = null;
    messages = [];
    setHidden(app, true);

    const session = getSession();
    if (!session) {
      showOnly(gate);
      return;
    }
    if (isManager()) {
      showOnly(managerNote);
      return;
    }
    const user: SessionUserLike = {
      id: session.user.id,
      email: session.user.email,
      data: session.user.data,
    };
    activeUserId = user.id;
    showOnly(loading);
    try {
      let profile = null;
      try {
        profile = await ensureCustomerProfile(user);
      } catch (error) {
        console.warn("[ecoflow] profile unavailable for chat", error);
      }
      profileName = profile?.name || sessionDisplayName(session) || "Клієнт";
      const convo = await ensureConversation(user, profileName);
      const history = await loadMessages(user.id);
      if (token !== viewToken) return;
      conversation = convo;
      messages = history;
      renderMessages();
      showOnly(app);
      void connectStream(user.id);
    } catch (error) {
      if (token !== viewToken) return;
      console.error("[ecoflow] chat initialization failed", error);
      showOnly(gate);
      showToast(`Не вдалося відкрити чат: ${errorMessage(error)}`, { type: "error" });
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    const session = getSession();
    if (!session || !conversation || session.user.id !== activeUserId) return;
    const text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    const user = session.user;
    const now = new Date().toISOString();
    const messageId = `msg_${crypto.randomUUID()}`;
    const message: ChatMessage = {
      id: messageId,
      conversationId: user.id,
      customerId: user.id,
      senderId: user.id,
      senderRole: "customer",
      senderName: profileName,
      text,
      createdAt: now,
    };

    setSending(true);
    try {
      await project.documents("messages").create({ id: messageId, data: { ...message } });
      const nextUnread = (Number(conversation.unreadManager) || 0) + 1;
      const convoUpdate = {
        lastMessage: text,
        lastMessageAt: now,
        unreadManager: nextUnread,
        updatedAt: now,
      };
      try {
        await project.documents("conversations").update(user.id, convoUpdate);
        conversation = { ...conversation, ...convoUpdate };
      } catch (error) {
        console.warn("[ecoflow] conversation update failed", error);
      }
      try {
        await project.realtime.set(`/chat/${user.id}/stream`, {
          customerId: user.id,
          message,
          updatedAt: now,
        });
      } catch (error) {
        console.warn("[ecoflow] chat stream publish failed", error);
      }
      addMessage(message);
      input.value = "";
      input.style.height = "auto";
      input.focus();
    } catch (error) {
      showToast(errorMessage(error), { type: "error" });
    } finally {
      setSending(false);
    }
  });

  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  window.addEventListener("ecoflow:auth", () => {
    void prepare();
  });

  void prepare();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initChatPage);
  else initChatPage();
}
