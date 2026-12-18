import { assetUrl } from "../config";
import type { Product } from "../types";

const STORAGE_KEY = "ecoflow.cart.v1";

let cart: CartItem[] | null = null;

export interface CartItem {
  id: string;
  slug: string;
  sku: string;
  name: string;
  price: number;
  image: string;
  qty: number;
  stock: number;
}

function readStorage(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (line): line is CartItem =>
        line &&
        typeof line.id === "string" &&
        typeof line.slug === "string" &&
        typeof line.name === "string" &&
        typeof line.price === "number" &&
        typeof line.qty === "number" &&
        line.qty > 0,
    );
  } catch {
    return [];
  }
}

function persist() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cart ?? []));
  } catch {
    // Ignore storage quota / private mode; cart still works for this page view.
  }
}

function emit() {
  window.dispatchEvent(new CustomEvent("ecoflow:cart"));
  updateCartBadges();
}

export function getCart(): CartItem[] {
  if (cart === null) cart = readStorage();
  return cart;
}

export function cartCount(): number {
  return getCart().reduce((sum, line) => sum + line.qty, 0);
}

export function cartSubtotal(): number {
  return getCart().reduce((sum, line) => sum + line.price * line.qty, 0);
}

export function addToCart(
  product: Pick<Product, "id" | "slug" | "sku" | "name" | "price" | "image" | "stock">,
  qty = 1,
): number {
  const items = getCart();
  const maxStock = Math.max(0, Number(product.stock) || 0);
  if (maxStock === 0) return 0;
  const desired = Math.max(1, Math.floor(qty) || 1);
  const existing = items.find((line) => line.id === product.id);
  if (existing) {
    existing.price = product.price;
    existing.stock = maxStock;
    existing.qty = Math.min(maxStock, existing.qty + desired);
  } else {
    items.push({
      id: product.id,
      slug: product.slug,
      sku: product.sku,
      name: product.name,
      price: product.price,
      image: assetUrl(product.image),
      qty: Math.min(maxStock, desired),
      stock: maxStock,
    });
  }
  persist();
  emit();
  return existing ? existing.qty : desired;
}

export function updateQty(id: string, qty: number) {
  const items = getCart();
  const line = items.find((item) => item.id === id);
  if (!line) return;
  const next = Math.max(1, Math.floor(qty) || 1);
  line.qty = Math.min(Math.max(1, line.stock || next), next);
  persist();
  emit();
}

export function removeFromCart(id: string) {
  cart = getCart().filter((line) => line.id !== id);
  persist();
  emit();
}

export function clearCart() {
  cart = [];
  persist();
  emit();
}

export function updateCartBadges() {
  const count = cartCount();
  document.querySelectorAll<HTMLElement>("[data-cart-count]").forEach((badge) => {
    badge.textContent = String(count);
    badge.hidden = count === 0;
  });
}

export function initCartBadges() {
  updateCartBadges();
  window.addEventListener("ecoflow:cart", updateCartBadges);
}
