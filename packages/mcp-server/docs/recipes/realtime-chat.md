# Recipe: two-way chat with persistence + instant push

Pattern used by the EcoFlow storefront:

1. **Persist every message** in the `messages` collection via REST/SDK so history survives reloads.
2. **Push a lightweight signal** (or the message itself) on a realtime stream path so the other side
   updates instantly without polling:
   - customer stream: `/chat/<customerId>/stream`
   - manager subscribes to `/chat/**` and the `messages` collection; customers subscribe to their
     own stream and to `messages` (rules filter rows to `document.customerId == auth.uid`).

```ts
// ---- Customer side --------------------------------------------------------
const customer = client.project(projectId, {
  apiKey: publicKey,
  token: () => customerToken,
});

// Send: persist first, then ping the stream so the manager UI refreshes immediately
const message = await customer.documents("messages").create({
  data: {
    customerId: customerId,       // must equal auth.uid by rule
    senderId: customerId,
    senderRole: "customer",
    text,
    createdAt: new Date().toISOString(),
    read: false,
  },
});

await customer.realtime.set(`/chat/${customerId}/stream`, {
  lastMessageId: message.id,
  senderRole: "customer",
  at: Date.now(),
});

// Receive: live updates for own messages + stream pings (in case rules keep messages private to managers)
const customerWs = customer.realtime.ws({ reconnect: true });
customerWs.onEvent((event) => {
  if (event.subscription === "collection:messages") appendMessage(event.data.document ?? event.data);
  if (event.subscription === `path:/chat/${customerId}/stream`) onManagerTypingOrReply(event.data);
});
await customerWs.connect();
await customerWs.subscribeCollection("messages");
await customerWs.subscribePath(`/chat/${customerId}/stream`);

// ---- Manager side ---------------------------------------------------------
const manager = client.project(projectId, {
  apiKey: publicKey,
  token: () => managerProjectToken,
});

const managerWs = manager.realtime.ws({ reconnect: true });
managerWs.onEvent((event) => {
  if (event.subscription === "collection:messages") updateConversations(event.data);
  if (event.subscription === "path:/chat/**") markCustomerOnline(event.data);
});
await managerWs.connect();
await managerWs.subscribeCollection("messages");
await managerWs.subscribePath("/chat/**");

// Manager reply: persist with senderRole "manager", then ping the customer's stream
await manager.documents("messages").create({
  data: {
    customerId,
    senderId: managerUserId,
    senderRole: "manager",
    text: reply,
    createdAt: new Date().toISOString(),
    read: false,
  },
});
await manager.realtime.set(`/chat/${customerId}/stream`, {
  lastMessageId: replyId,
  senderRole: "manager",
  at: Date.now(),
});
```

Rules sketch:

```json
{
  "collections": {
    "messages": {
      "read": "auth != null && (document.customerId == auth.uid || auth.token.role == \"manager\")",
      "create": "auth != null && ((request.data.senderId == auth.uid && request.data.customerId == auth.uid) || auth.token.role == \"manager\")",
      "update": "auth != null && auth.token.role == \"manager\"",
      "delete": "false"
    }
  },
  "realtime": {
    "/chat/**": { "read": "auth != null", "write": "auth != null" }
  }
}
```

Why hybrid?
- The durable source of truth is `messages`; the stream node is ephemeral fan-out/notification.
- Even if the customer cannot read other customers' messages (rules filter rows), the manager
  subscription `/chat/**` sees activity for every customer stream; the manager then fetches the
  relevant `messages` rows.
- Avoid polling. If two managers are online, both see new messages via `collection:messages`.

Security tips:
- Use the most specific realtime glob that fits; do not allow anonymous `/chat/**` writes in
  production unless you intentionally want it.
- Persisted messages are readable only per rules; never trust `senderId` alone — enforce equality
  with `auth.uid` (done above) and manager role for replies (customize if customers shouldn't send
  with manager role).
- Message content is app data: sanitize on render (React escapes text; never use `innerHTML` with
  user content).
