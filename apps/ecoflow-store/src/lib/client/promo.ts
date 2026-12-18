import { formatUAH } from "../format";
import type { PromoCode } from "../types";
import { project } from "./bunbase";

const STORAGE_KEY = "ecoflow.promo.v1";

export interface PromoValidation {
  ok: boolean;
  code: string;
  promo: PromoCode | null;
  discount: number;
  message: string;
}

export function getAppliedPromoCode(): string | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value ? value.trim().toUpperCase() : null;
  } catch {
    return null;
  }
}

export function setAppliedPromoCode(code: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, code.trim().toUpperCase());
  } catch {
    // Ignore private-mode storage errors.
  }
}

export function clearAppliedPromoCode() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore.
  }
}

export async function validatePromoCode(
  rawCode: string,
  subtotal: number,
): Promise<PromoValidation> {
  const code = rawCode.trim().toUpperCase();
  if (!code) {
    return { ok: false, code, promo: null, discount: 0, message: "Введіть промокод." };
  }
  try {
    const result = await project.documents("promo_codes").list({ limit: 100 });
    const docs = result.documents as unknown as { id: string; data: PromoCode }[];
    const found = docs.find(
      (doc) =>
        String(doc.data.code ?? doc.id).toUpperCase() === code ||
        String(doc.id).toUpperCase() === code,
    );
    if (!found) {
      return { ok: false, code, promo: null, discount: 0, message: "Промокод не знайдено." };
    }
    const promo = { ...found.data, id: found.data.id || found.id };
    if (!promo.active) {
      return { ok: false, code, promo, discount: 0, message: "Промокод неактивний." };
    }
    if (promo.expiresAt) {
      const expires = new Date(promo.expiresAt).getTime();
      if (Number.isFinite(expires) && expires < Date.now()) {
        return { ok: false, code, promo, discount: 0, message: "Термін дії промокоду минув." };
      }
    }
    const minTotal = Number(promo.minOrderTotal) || 0;
    if (subtotal < minTotal) {
      return {
        ok: false,
        code,
        promo,
        discount: 0,
        message: `Промокод діє для замовлень від ${formatUAH(minTotal)}.`,
      };
    }
    const value = Number(promo.discountValue) || 0;
    const discount =
      promo.discountType === "percent"
        ? Math.round((subtotal * value) / 100)
        : Math.min(subtotal, Math.round(value));
    if (discount <= 0) {
      return { ok: false, code, promo, discount: 0, message: "Промокод не дає знижки для цього кошика." };
    }
    const label =
      promo.discountType === "percent" ? `−${value}%` : `−${formatUAH(value)}`;
    return {
      ok: true,
      code,
      promo,
      discount,
      message: `Застосовано ${label}${promo.description ? ` · ${promo.description}` : ""}`,
    };
  } catch (error) {
    return {
      ok: false,
      code,
      promo: null,
      discount: 0,
      message: "Не вдалося перевірити промокод. Спробуйте ще раз.",
    };
  }
}
