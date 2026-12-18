export interface Product {
  id: string;
  sku: string;
  name: string;
  slug: string;
  badge?: string | null;
  image: string;
  price: number;
  oldPrice?: number | null;
  stock: number;
  rating: number;
  reviewsCount: number;
  inStock: boolean;
  outputW?: number | null;
  capacityWh?: number | null;
  solarInputW?: number | null;
  category: string;
  categoryId: string;
  currency: string;
  featured: boolean;
  features: string[];
  weightKg?: number | null;
  createdAt: string;
  description: string;
  warrantyMonths?: number | null;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  sortOrder: number;
}

export interface Review {
  id: string;
  productId: string;
  author: string;
  rating: number;
  title: string;
  text: string;
  verified?: boolean;
  createdAt: string;
}

export interface PromoCode {
  id: string;
  code: string;
  active: boolean;
  expiresAt?: string | null;
  description?: string;
  discountType: "percent" | "fixed";
  discountValue: number;
  minOrderTotal?: number;
}

export interface OrderItem {
  productId?: string;
  sku: string;
  name: string;
  price: number;
  qty: number;
  image?: string;
}

export interface OrderHistoryEntry {
  status: string;
  at: string;
  by?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId?: string;
  customerId?: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  city: string;
  address?: string;
  deliveryMethod: string;
  paymentMethod: string;
  comment?: string;
  items: OrderItem[];
  subtotal?: number;
  discount?: number;
  promoCode?: string | null;
  total: number;
  status: string;
  createdAt: string;
  updatedAt?: string;
  history?: OrderHistoryEntry[];
}

export interface CustomerProfile {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  address: string;
  tier?: string;
  createdAt?: string;
  ordersCount?: number;
  totalSpent?: number;
}

export interface Conversation {
  id: string;
  customerId: string;
  customerName: string;
  customerEmail?: string;
  subject?: string;
  lastMessage?: string;
  lastMessageAt?: string;
  unreadManager?: number;
  unreadCustomer?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  customerId: string;
  senderId: string;
  senderRole: "customer" | "manager";
  senderName: string;
  text: string;
  createdAt: string;
}

export interface Banner {
  title?: string;
  subtitle?: string;
  discountText?: string;
  active?: boolean;
}

export interface CartLine {
  id: string;
  slug: string;
  sku: string;
  name: string;
  price: number;
  image: string;
  qty: number;
  stock: number;
}

export interface ProjectSessionUser {
  id: string;
  email: string;
  data: Record<string, unknown>;
}

export interface SessionState {
  accessToken: string;
  expiresAt: number;
  user: ProjectSessionUser;
}

export interface Doc<T> {
  id: string;
  data: T;
  version?: number;
  createdAt?: string;
  updatedAt?: string;
}
