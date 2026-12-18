import { createClient } from "@bunbase/sdk";
import type {
  Banner,
  Category,
  Doc,
  Product,
  PromoCode,
  Review,
} from "../types";

const DEFAULT_PROJECT_ID = "proj_NG3WViJKqjTtztfbTvLI";
const DEFAULT_PUBLIC_KEY = "bb_pk_live_XaAyDTYNdXdn9-Yy2U3WUgPR9To1PeOS";

const baseUrl = process.env.BUNBASE_API_URL ?? "http://localhost:3000";
const projectId = process.env.BUNBASE_PROJECT_ID ?? DEFAULT_PROJECT_ID;
const publicKey = process.env.BUNBASE_PUBLIC_KEY ?? DEFAULT_PUBLIC_KEY;

const sdk = createClient({ baseUrl });
export const serverProject = sdk.project(projectId, { apiKey: publicKey });

async function listDocs<T>(
  collection: string,
  options: { where?: Record<string, unknown>; limit?: number } = {},
): Promise<Doc<T>[]> {
  try {
    const result = await serverProject.documents(collection).list({
      limit: options.limit ?? 100,
      ...(options.where ? { where: options.where } : {}),
    });
    return result.documents as unknown as Doc<T>[];
  } catch (error) {
    console.error(`[ecoflow] failed to load ${collection}:`, error);
    return [];
  }
}

export async function getProducts(): Promise<Product[]> {
  const docs = await listDocs<Product>("products");
  return docs
    .map((doc) => ({ ...doc.data, id: doc.data.id || doc.id }))
    .sort((a, b) => {
      if (a.featured !== b.featured) return Number(b.featured) - Number(a.featured);
      return a.name.localeCompare(b.name, "uk");
    });
}

export async function getCategories(): Promise<Category[]> {
  const docs = await listDocs<Category>("categories");
  return docs
    .map((doc) => ({ ...doc.data, id: doc.data.id || doc.id }))
    .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  const docs = await listDocs<Product>("products", { where: { slug } });
  const match = docs.find((doc) => doc.data.slug === slug) ?? docs[0];
  return match ? { ...match.data, id: match.data.id || match.id } : null;
}

export async function getReviews(productId: string): Promise<Review[]> {
  const docs = await listDocs<Review>("reviews", { where: { productId } });
  return docs
    .map((doc) => ({ ...doc.data, id: doc.data.id || doc.id }))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function getPromoCodes(): Promise<PromoCode[]> {
  const docs = await listDocs<PromoCode>("promo_codes");
  return docs.map((doc) => ({ ...doc.data, id: doc.data.id || doc.id }));
}

export async function getBanner(): Promise<Banner | null> {
  try {
    const node = await serverProject.realtime.get("/store/banner");
    return (node.value as Banner) ?? null;
  } catch (error) {
    console.error("[ecoflow] failed to load banner:", error);
    return null;
  }
}

export function serverApiBase(): string {
  return baseUrl;
}

export function serverProjectId(): string {
  return projectId;
}
