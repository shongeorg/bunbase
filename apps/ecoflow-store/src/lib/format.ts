const uah = new Intl.NumberFormat("uk-UA", {
  style: "currency",
  currency: "UAH",
  maximumFractionDigits: 0,
});

const dateTime = new Intl.DateTimeFormat("uk-UA", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const dateOnly = new Intl.DateTimeFormat("uk-UA", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const timeOnly = new Intl.DateTimeFormat("uk-UA", {
  hour: "2-digit",
  minute: "2-digit",
});

export function formatUAH(value: number | null | undefined): string {
  return uah.format(Math.round(Number(value) || 0)).replace(/\u00A0/g, " ");
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return dateTime.format(date).replace(/,/g, "");
}

export function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return dateOnly.format(date);
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return timeOnly.format(date);
}

export const ORDER_STATUSES = ["new", "paid", "packed", "shipped", "delivered", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<string, string> = {
  new: "Нове",
  paid: "Оплачено",
  packed: "Зібрано",
  shipped: "Відправлено",
  delivered: "Доставлено",
  cancelled: "Скасовано",
};

export const ORDER_FLOW: OrderStatus[] = ["new", "paid", "packed", "shipped", "delivered"];

export function nextOrderStatus(status: string): OrderStatus | null {
  if (status === "cancelled" || status === "delivered") return null;
  const index = ORDER_FLOW.indexOf(status as OrderStatus);
  if (index < 0 || index >= ORDER_FLOW.length - 1) return null;
  return ORDER_FLOW[index + 1]!;
}

export const DELIVERY_LABELS: Record<string, string> = {
  "nova-poshta": "Нова пошта (відділення / поштомат)",
  courier: "Кур'єр по Києву (сьогодні–завтра)",
  pickup: "Самовивіз зі шоуруму в Києві",
};

export const PAYMENT_LABELS: Record<string, string> = {
  card: "Оплата карткою онлайн",
  cash_on_delivery: "Післяплата при отриманні",
  installment: "Оплата частинами",
  apple_pay: "Apple Pay / Google Pay",
};

export function orderNumberFromId(id: string): string {
  return id.startsWith("ORD-") ? `EF-${id.slice(4)}` : id;
}

export function initials(name: string | undefined | null): string {
  const parts = String(name ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "EF";
  return parts
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const candidate = error as { message?: string; code?: string; status?: number };
    if (candidate.code === "RULE_DENIED") return "Недостатньо прав для цієї дії.";
    if (candidate.code === "PROJECT_USER_EXISTS") return "Користувач із таким email уже зареєстрований.";
    if (candidate.code === "INVALID_CREDENTIALS") return "Невірний email або пароль.";
    if (candidate.code === "INVALID_PASSWORD") return "Пароль має містити від 8 до 256 символів.";
    if (candidate.code === "DOCUMENT_EXISTS") return "Запис уже існує.";
    if (candidate.code === "DOCUMENT_NOT_FOUND") return "Запис не знайдено.";
    if (typeof candidate.message === "string" && candidate.message.length > 0) {
      return candidate.message;
    }
  }
  if (error instanceof Error) return error.message;
  return "Щось пішло не так. Спробуйте ще раз.";
}
