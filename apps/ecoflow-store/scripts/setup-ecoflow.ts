/**
 * Idempotent EcoFlow mini-shop bootstrap for a running BunBase instance.
 *
 * - updates the published Security Rules (manager role, private orders/messages, chat stream)
 * - links product artwork to the Astro storefront SVGs
 * - creates demo customer + manager project users (roles are owner-managed)
 * - seeds a real conversation, messages and an order owned by the demo customer
 *
 * Env: API_URL, ECOFLOW_PROJECT_ID, ECOFLOW_PUBLIC_KEY, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD.
 */
const API_URL = (process.env.API_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const PROJECT_ID = process.env.ECOFLOW_PROJECT_ID ?? "proj_NG3WViJKqjTtztfbTvLI";
const PUBLIC_KEY = process.env.ECOFLOW_PUBLIC_KEY ?? "bb_pk_live_XaAyDTYNdXdn9-Yy2U3WUgPR9To1PeOS";
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? "admin@bunbase.local";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? "admin!123456";

const MANAGER_EMAIL = process.env.ECOFLOW_MANAGER_EMAIL ?? "manager@ecoflow.ua";
const MANAGER_PASSWORD = process.env.ECOFLOW_MANAGER_PASSWORD ?? "EcoFlowManager#2026";
const CUSTOMER_EMAIL = process.env.ECOFLOW_CUSTOMER_EMAIL ?? "customer@ecoflow.ua";
const CUSTOMER_PASSWORD = process.env.ECOFLOW_CUSTOMER_PASSWORD ?? "EcoFlowClient#2026";

type Json = Record<string, any>;
interface ApiResult {
  status: number;
  body: any;
}

async function api(
  method: string,
  path: string,
  options: { token?: string; apiKey?: string; body?: unknown } = {},
): Promise<ApiResult> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.apiKey) headers["x-api-key"] = options.apiKey;
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function errorText(result: ApiResult): string {
  return `${result.status} ${JSON.stringify(result.body)}`;
}

const MANAGER_RULE = "auth != null && auth.token.role == 'manager'";

const RULES: Json = {
  collections: {
    categories: {
      read: "true",
      create: MANAGER_RULE,
      update: MANAGER_RULE,
      delete: MANAGER_RULE,
    },
    products: {
      read: "true",
      create: MANAGER_RULE,
      update: MANAGER_RULE,
      delete: MANAGER_RULE,
    },
    reviews: {
      read: "true",
      create: "auth != null && request.data.authorId == auth.uid",
      update: MANAGER_RULE,
      delete: MANAGER_RULE,
    },
    promo_codes: {
      read: "true",
      create: MANAGER_RULE,
      update: MANAGER_RULE,
      delete: MANAGER_RULE,
    },
    customers: {
      read: "auth != null && (auth.token.role == 'manager' || document.userId == auth.uid)",
      create: "auth != null && request.data.userId == auth.uid",
      update:
        "auth != null && (auth.token.role == 'manager' || (document.userId == auth.uid && request.data.userId == auth.uid))",
      delete: MANAGER_RULE,
    },
    orders: {
      read: "auth != null && (auth.token.role == 'manager' || document.userId == auth.uid)",
      create:
        "auth != null && (auth.token.role == 'manager' || (auth.token.role == 'customer' && request.data.userId == auth.uid && request.data.status == 'new'))",
      update: MANAGER_RULE,
      delete: MANAGER_RULE,
    },
    conversations: {
      read: "auth != null && (auth.token.role == 'manager' || document.customerId == auth.uid)",
      create:
        "auth != null && (auth.token.role == 'manager' || (request.data.customerId == auth.uid && request.docId == auth.uid))",
      update: "auth != null && (auth.token.role == 'manager' || document.customerId == auth.uid)",
      delete: MANAGER_RULE,
    },
    messages: {
      read: "auth != null && (auth.token.role == 'manager' || document.customerId == auth.uid)",
      create:
        "auth != null && request.data.senderId == auth.uid && ((auth.token.role == 'manager' && request.data.senderRole == 'manager') || (auth.token.role == 'customer' && request.data.senderRole == 'customer' && request.data.customerId == auth.uid))",
      update: MANAGER_RULE,
      delete: MANAGER_RULE,
    },
  },
  realtime: {
    "/stock/*": { read: "true", write: MANAGER_RULE },
    "/store/banner": { read: "true", write: MANAGER_RULE },
    "/order-status/*": {
      read: "auth != null && (auth.token.role == 'manager' || document.customerId == auth.uid)",
      write:
        "auth != null && (auth.token.role == 'manager' || (document == null && request.data.customerId == auth.uid && request.data.status == 'new'))",
    },
    "/chat/**": {
      read: "auth != null && (auth.token.role == 'manager' || document.customerId == auth.uid)",
      write:
        "auth != null && (auth.token.role == 'manager' || (request.data.customerId == auth.uid && (document == null || document.customerId == auth.uid) && (request.data.message == null || request.data.message.senderId == auth.uid)))",
    },
  },
};

async function main() {
  console.log(`[setup] ${API_URL} · project ${PROJECT_ID}`);

  const health = await api("GET", "/health");
  assert(health.status === 200, `BunBase is not healthy: ${errorText(health)}`);

  const adminSignIn = await api("POST", "/v1/auth/signin", {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  assert(adminSignIn.status === 200, `admin sign-in failed: ${errorText(adminSignIn)}`);
  const adminToken: string = adminSignIn.body.accessToken;

  // 1. Rules (draft + publish)
  const draft = await api("PUT", `/v1/projects/${PROJECT_ID}/rules`, {
    token: adminToken,
    body: { rules: RULES },
  });
  assert(draft.status === 200, `rules draft failed: ${errorText(draft)}`);
  const published = await api("POST", `/v1/projects/${PROJECT_ID}/rules/publish`, {
    token: adminToken,
  });
  assert(published.status === 200, `rules publish failed: ${errorText(published)}`);
  console.log(`[setup] rules published v${published.body.rules.version}`);

  // 2. Demo project users (owner-managed roles)
  const usersBefore = await api("GET", `/v1/projects/${PROJECT_ID}/auth/users?limit=500`, {
    token: adminToken,
  });
  assert(usersBefore.status === 200, `list users failed: ${errorText(usersBefore)}`);
  const usersByEmail = new Map<string, Json>(
    usersBefore.body.users.map((user: Json) => [String(user.email).toLowerCase(), user]),
  );

  async function ensureUser(email: string, password: string, profile: Json): Promise<Json> {
    const key = email.toLowerCase();
    let user = usersByEmail.get(key);
    if (!user) {
      const signup = await api("POST", `/v1/projects/${PROJECT_ID}/auth/signup`, {
        apiKey: PUBLIC_KEY,
        body: { email, password, data: profile },
      });
      assert(signup.status === 201, `signup ${email} failed: ${errorText(signup)}`);
      const created = signup.body.user as Json;
      user = created;
      usersByEmail.set(key, created);
      return created;
    }
    return user;
  }

  const managerUser = await ensureUser(MANAGER_EMAIL, MANAGER_PASSWORD, {
    displayName: "Олександр Ковальчук",
    position: "Менеджер продажів",
  });
  await ensureUser(CUSTOMER_EMAIL, CUSTOMER_PASSWORD, {
    displayName: "Ірина Коваленко",
    phone: "+380671234567",
    city: "Київ",
  });

  const promote = await api("PATCH", `/v1/projects/${PROJECT_ID}/auth/users/${managerUser.id}`, {
    token: adminToken,
    body: {
      data: {
        role: "manager",
        displayName: "Олександр Ковальчук",
        position: "Менеджер продажів",
      },
    },
  });
  assert(promote.status === 200, `promote manager failed: ${errorText(promote)}`);

  const managerSession = await api("POST", `/v1/projects/${PROJECT_ID}/auth/signin`, {
    apiKey: PUBLIC_KEY,
    body: { email: MANAGER_EMAIL, password: MANAGER_PASSWORD },
  });
  assert(managerSession.status === 200, `manager sign-in failed: ${errorText(managerSession)}`);
  const managerToken: string = managerSession.body.accessToken;
  assert(managerSession.body.user.data.role === "manager", "manager role missing from session");

  const customerSession = await api("POST", `/v1/projects/${PROJECT_ID}/auth/signin`, {
    apiKey: PUBLIC_KEY,
    body: { email: CUSTOMER_EMAIL, password: CUSTOMER_PASSWORD },
  });
  assert(customerSession.status === 200, `customer sign-in failed: ${errorText(customerSession)}`);
  const customerToken: string = customerSession.body.accessToken;
  const customerId: string = customerSession.body.user.id;
  const managerId: string = managerSession.body.user.id;
  console.log(`[setup] users ready: manager=${managerId} customer=${customerId}`);

  // 3. Product artwork paths
  const products = await api("GET", `/v1/projects/${PROJECT_ID}/collections/products/documents?limit=100`, {
    token: adminToken,
  });
  assert(products.status === 200, `list products failed: ${errorText(products)}`);
  for (const doc of products.body.documents) {
    const image = String(doc.data.image ?? "");
    if (!image.endsWith(".svg") || image.startsWith("http")) {
      const nextImage = image.replace(/\.(jpe?g|png|webp)$/i, ".svg");
      const updated = await api(
        "PATCH",
        `/v1/projects/${PROJECT_ID}/collections/products/documents/${encodeURIComponent(doc.id)}`,
        { token: adminToken, body: { data: { image: nextImage } } },
      );
      assert(updated.status === 200, `update product image ${doc.id}: ${errorText(updated)}`);
    }
  }
  console.log(`[setup] product artwork linked (${products.body.documents.length})`);

  // 4. Demo customer profile (customer-owned, enforced by rules)
  const customerProfile = {
    id: customerId,
    userId: customerId,
    name: "Ірина Коваленко",
    email: CUSTOMER_EMAIL,
    phone: "+380671234567",
    city: "Київ",
    address: "Відділення Нової пошти №12, вул. Хрещатик, 22",
    tier: "Клієнт",
    createdAt: new Date().toISOString(),
    ordersCount: 1,
    totalSpent: 129999,
  };
  const existingProfile = await api(
    "GET",
    `/v1/projects/${PROJECT_ID}/collections/customers/documents/${customerId}`,
    { token: customerToken, apiKey: PUBLIC_KEY },
  );
  if (existingProfile.status === 404) {
    const created = await api("POST", `/v1/projects/${PROJECT_ID}/collections/customers/documents`, {
      token: customerToken,
      apiKey: PUBLIC_KEY,
      body: { id: customerId, data: customerProfile },
    });
    assert(created.status === 201, `customer profile create failed: ${errorText(created)}`);
  } else {
    assert(existingProfile.status === 200, `customer profile read failed: ${errorText(existingProfile)}`);
    const updated = await api(
      "PATCH",
      `/v1/projects/${PROJECT_ID}/collections/customers/documents/${customerId}`,
      { token: customerToken, apiKey: PUBLIC_KEY, body: { data: customerProfile } },
    );
    assert(updated.status === 200, `customer profile update failed: ${errorText(updated)}`);
  }

  // 5. Demo conversation + messages + chat stream node
  const seededAt = new Date(Date.now() - 18 * 60 * 1000).toISOString();
  const replyAt = new Date(Date.now() - 12 * 60 * 1000).toISOString();
  const message1 = {
    id: "seed-msg-1",
    conversationId: customerId,
    customerId,
    senderId: customerId,
    senderRole: "customer",
    senderName: "Ірина Коваленко",
    text: "Вітаю! Підкажіть, чи підійде DELTA 2 Max для резервного живлення квартири в Києві?",
    createdAt: seededAt,
  };
  const message2 = {
    id: "seed-msg-2",
    conversationId: customerId,
    customerId,
    senderId: managerId,
    senderRole: "manager",
    senderName: "Олександр, EcoFlow",
    text: "Добрий день! Так, DELTA 2 Max на 2 кВт·год легко живить роутер, холодильник і освітлення. Можемо організувати доставку Новою поштою вже завтра.",
    createdAt: replyAt,
  };

  async function ensureMessage(message: Json, token: string) {
    const existing = await api(
      "GET",
      `/v1/projects/${PROJECT_ID}/collections/messages/documents/${message.id}`,
      { token, apiKey: PUBLIC_KEY },
    );
    if (existing.status === 200) return;
    assert(existing.status === 404, `message read failed: ${errorText(existing)}`);
    const created = await api("POST", `/v1/projects/${PROJECT_ID}/collections/messages/documents`, {
      token,
      apiKey: PUBLIC_KEY,
      body: { id: message.id, data: message },
    });
    assert(created.status === 201, `message create ${message.id} failed: ${errorText(created)}`);
  }

  await ensureMessage(message1, customerToken);
  await ensureMessage(message2, managerToken);

  const conversation = {
    id: customerId,
    customerId,
    customerName: "Ірина Коваленко",
    customerEmail: CUSTOMER_EMAIL,
    subject: "Підбір станції для квартири",
    lastMessage: message2.text,
    lastMessageAt: replyAt,
    unreadManager: 0,
    unreadCustomer: 0,
    createdAt: seededAt,
    updatedAt: replyAt,
  };
  const existingConversation = await api(
    "GET",
    `/v1/projects/${PROJECT_ID}/collections/conversations/documents/${customerId}`,
    { token: customerToken, apiKey: PUBLIC_KEY },
  );
  if (existingConversation.status === 404) {
    const created = await api("POST", `/v1/projects/${PROJECT_ID}/collections/conversations/documents`, {
      token: customerToken,
      apiKey: PUBLIC_KEY,
      body: { id: customerId, data: conversation },
    });
    assert(created.status === 201, `conversation create failed: ${errorText(created)}`);
  } else {
    assert(existingConversation.status === 200, `conversation read failed: ${errorText(existingConversation)}`);
    const updated = await api(
      "PATCH",
      `/v1/projects/${PROJECT_ID}/collections/conversations/documents/${customerId}`,
      { token: managerToken, apiKey: PUBLIC_KEY, body: { data: conversation } },
    );
    assert(updated.status === 200, `conversation update failed: ${errorText(updated)}`);
  }

  const existingStream = await api(
    "GET",
    `/v1/projects/${PROJECT_ID}/realtime/path/chat/${customerId}/stream`,
    { token: adminToken },
  );
  assert(existingStream.status === 200, `stream node read failed: ${errorText(existingStream)}`);
  if (!existingStream.body.node.exists) {
    const stream = await api(
      "PUT",
      `/v1/projects/${PROJECT_ID}/realtime/path/chat/${customerId}/stream`,
      {
        token: managerToken,
        apiKey: PUBLIC_KEY,
        body: { value: { customerId, message: message2, updatedAt: replyAt } },
      },
    );
    assert(stream.status === 200, `stream node create failed: ${errorText(stream)}`);
  }

  // 6. Demo order owned by the demo customer
  const orderId = "ORD-2026-1048";
  const existingOrder = await api(
    "GET",
    `/v1/projects/${PROJECT_ID}/collections/orders/documents/${orderId}`,
    { token: managerToken, apiKey: PUBLIC_KEY },
  );
  if (existingOrder.status === 404) {
    const orderAt = new Date(Date.now() - 40 * 60 * 1000).toISOString();
    const order = {
      id: orderId,
      orderNumber: "EF-2026-1048",
      userId: customerId,
      customerId,
      customerName: "Ірина Коваленко",
      customerEmail: CUSTOMER_EMAIL,
      customerPhone: "+380671234567",
      city: "Київ",
      address: "Відділення Нової пошти №12, вул. Хрещатик, 22",
      deliveryMethod: "nova-poshta",
      paymentMethod: "card",
      comment: "Зателефонуйте за 30 хвилин до доставки",
      items: [
        {
          productId: "delta-2-max",
          sku: "EF-D2M-2048",
          name: "EcoFlow DELTA 2 Max",
          price: 129999,
          qty: 1,
          image: "/assets/products/delta-2-max.svg",
        },
      ],
      subtotal: 129999,
      discount: 0,
      promoCode: null,
      total: 129999,
      status: "new",
      createdAt: orderAt,
      updatedAt: orderAt,
      history: [{ status: "new", at: orderAt, by: "customer" }],
    };
    const createdOrder = await api("POST", `/v1/projects/${PROJECT_ID}/collections/orders/documents`, {
      token: customerToken,
      apiKey: PUBLIC_KEY,
      body: { id: orderId, data: order },
    });
    assert(createdOrder.status === 201, `order seed failed: ${errorText(createdOrder)}`);
    const statusNode = await api(
      "PUT",
      `/v1/projects/${PROJECT_ID}/realtime/path/order-status/${orderId}`,
      {
        token: customerToken,
        apiKey: PUBLIC_KEY,
        body: { value: { orderId, customerId, status: "new", updatedAt: orderAt } },
      },
    );
    assert(statusNode.status === 200, `order status node failed: ${errorText(statusNode)}`);
  } else {
    assert(existingOrder.status === 200, `order read failed: ${errorText(existingOrder)}`);
  }

  console.log("[setup] done");
  console.log(`[setup] manager  ${MANAGER_EMAIL} / ${MANAGER_PASSWORD}`);
  console.log(`[setup] customer ${CUSTOMER_EMAIL} / ${CUSTOMER_PASSWORD}`);
}

main().catch((error) => {
  console.error("[setup] failed:", error);
  process.exit(1);
});
