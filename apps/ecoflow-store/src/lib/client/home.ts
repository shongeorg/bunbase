import { openRealtime } from "./bunbase";

interface BannerValue {
  title?: string;
  subtitle?: string;
  discountText?: string;
  active?: boolean;
}

function applyBanner(value: unknown) {
  if (!value || typeof value !== "object") return;
  const banner = value as BannerValue;
  const strip = document.querySelector<HTMLElement>("[data-banner-strip]");
  if (!strip) return;
  const active = banner.active !== false && Boolean(banner.title || banner.subtitle);
  strip.hidden = !active;
  const title = strip.querySelector<HTMLElement>("[data-banner-title]");
  const subtitle = strip.querySelector<HTMLElement>("[data-banner-subtitle]");
  const discount = strip.querySelector<HTMLElement>("[data-banner-discount]");
  if (title && banner.title) title.textContent = banner.title;
  if (subtitle && banner.subtitle) subtitle.textContent = banner.subtitle;
  if (discount) {
    discount.textContent = banner.discountText ?? "";
    discount.hidden = !banner.discountText;
  }
}

export function initHomeLive() {
  if (!document.querySelector("[data-banner-strip]")) return;
  let ws;
  try {
    ws = openRealtime({ reconnect: true });
  } catch {
    return;
  }
  void ws
    .connect()
    .then(() =>
      ws?.subscribePath("/store/banner", {
        onSnapshot(snapshot) {
          if (snapshot.exists) applyBanner(snapshot.value);
        },
        onEvent(event) {
          applyBanner(event.data?.value ?? event.data);
        },
      }),
    )
    .catch(() => {
      // Server-rendered banner is already visible if realtime fails.
    });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initHomeLive);
  } else {
    initHomeLive();
  }
}
