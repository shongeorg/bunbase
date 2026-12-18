import type { CustomerProfile, Doc } from "../types";
import { project } from "./bunbase";

export interface SessionUserLike {
  id: string;
  email: string;
  data?: Record<string, unknown>;
}

function displayNameFromUser(user: SessionUserLike): string {
  const data = user.data ?? {};
  const candidates = [data.displayName, data.name, data.fullName];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  return user.email.split("@")[0] ?? "Клієнт";
}

export async function getCustomerProfile(
  userId: string,
): Promise<CustomerProfile | null> {
  try {
    const doc = (await project.documents("customers").get(userId)) as unknown as Doc<CustomerProfile>;
    return { ...doc.data, id: doc.data.id || doc.id };
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 404) return null;
    throw error;
  }
}

export async function ensureCustomerProfile(user: SessionUserLike): Promise<CustomerProfile> {
  const existing = await getCustomerProfile(user.id);
  if (existing) return existing;

  const data = user.data ?? {};
  const profile: CustomerProfile = {
    id: user.id,
    userId: user.id,
    name: displayNameFromUser(user),
    email: user.email,
    phone: typeof data.phone === "string" ? data.phone : "",
    city: typeof data.city === "string" ? data.city : "Київ",
    address: typeof data.address === "string" ? data.address : "",
    tier: "Клієнт",
    createdAt: new Date().toISOString(),
    ordersCount: 0,
    totalSpent: 0,
  };
  try {
    const created = (await project.documents("customers").create({
      id: user.id,
      data: { ...profile },
    })) as unknown as Doc<CustomerProfile>;
    return { ...created.data, id: created.data.id || created.id };
  } catch (error) {
    // A concurrent page load may have created the profile first.
    const status = (error as { status?: number })?.status;
    if (status === 409) {
      const retry = await getCustomerProfile(user.id);
      if (retry) return retry;
    }
    throw error;
  }
}

export async function recordOrderInProfile(
  profile: CustomerProfile,
  orderTotal: number,
): Promise<CustomerProfile> {
  const fresh = (await getCustomerProfile(profile.userId)) ?? profile;
  const next: CustomerProfile = {
    ...fresh,
    ordersCount: (Number(fresh.ordersCount) || 0) + 1,
    totalSpent: (Number(fresh.totalSpent) || 0) + Math.round(orderTotal),
  };
  const updated = (await project.documents("customers").update(profile.userId, {
    ordersCount: next.ordersCount,
    totalSpent: next.totalSpent,
  })) as unknown as Doc<CustomerProfile>;
  return { ...updated.data, id: updated.data.id || updated.id };
}
